const fs = require("fs");
const os = require("os");
const path = require("path");
const dotenv = require("dotenv");
const { monitorEventLoopDelay } = require("perf_hooks");
const { MongoClient } = require("mongodb");


dotenv.config();

const CONFIG = {
  inserts: parseInt(process.env.BENCH_INSERTS || "1000", 10),
  reads: parseInt(process.env.BENCH_READS || "1000", 10),
  updates: parseInt(process.env.BENCH_UPDATES || "500", 10),
  deletes: parseInt(process.env.BENCH_DELETES || "500", 10),
  concurrency: parseInt(process.env.BENCH_CONCURRENCY || "50", 10),
  sampleIntervalMs: parseInt(process.env.BENCH_SAMPLE_INTERVAL_MS || "250", 10),
  monthlyExecutions: parseInt(process.env.BENCH_MONTHLY_EXECUTIONS || "720", 10),
  computeCostPerHourUsd: parseFloat(process.env.BENCH_COMPUTE_COST_HOUR_USD || "0.05"),
  storageCostPerGbMonthUsd: parseFloat(process.env.BENCH_STORAGE_COST_GB_MONTH_USD || "0.10"),
  operationCostPerMillionUsd: parseFloat(process.env.BENCH_OPERATION_COST_MILLION_USD || "0.20")
};

function nowMs() {
  const [sec, nanosec] = process.hrtime();
  return sec * 1000 + nanosec / 1e6;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function stddev(values, avg) {
  if (values.length === 0) return 0;
  const variance = values.reduce((acc, value) => acc + (value - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function bytesToMb(value) {
  return value / 1024 / 1024;
}

function avg(values) {
  if (values.length === 0) return 0;
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

async function runWithConcurrency(items, worker, concurrency) {
  let index = 0;
  const results = [];

  async function runner() {
    while (index < items.length) {
      const current = index;
      index += 1;
      try {
        results[current] = await worker(items[current], current);
      } catch (error) {
        results[current] = { ok: false, error: error.message };
      }
    }
  }

  const safeConcurrency = Math.max(1, Math.min(concurrency, items.length || 1));
  const runners = Array.from({ length: safeConcurrency }, () => runner());
  await Promise.all(runners);
  return results;
}

function summarize(latencies, totalMs, errors = 0) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const count = latencies.length;
  const sum = latencies.reduce((acc, value) => acc + value, 0);
  const average = count > 0 ? sum / count : 0;
  const min = count > 0 ? sorted[0] : 0;
  const max = count > 0 ? sorted[sorted.length - 1] : 0;
  const totalOps = count + errors;

  return {
    count,
    errors,
    errorRatePercent: totalOps > 0 ? (errors / totalOps) * 100 : 0,
    totalMs,
    throughputOps: totalMs > 0 ? (count / totalMs) * 1000 : 0,
    avgMs: average,
    minMs: min,
    maxMs: max,
    stddevMs: stddev(latencies, average),
    p50Ms: percentile(sorted, 50),
    p75Ms: percentile(sorted, 75),
    p90Ms: percentile(sorted, 90),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99)
  };
}

function buildEventPayload(index) {
  return {
    code: `EVT-${String(index).padStart(5, "0")}`,
    title: `Evento Benchmark ${index}`,
    description: "Carga sintetica para benchmark detalhado de desempenho e eficiencia.",
    location: `Sala ${String((index % 12) + 1).padStart(2, "0")}`,
    category: ["aula", "reuniao", "orientacao", "seminario"][index % 4],
    startAt: new Date(Date.now() + index * 60000).toISOString(),
    endAt: new Date(Date.now() + (index + 60) * 60000).toISOString(),
    durationMinutes: 60,
    capacity: 20 + (index % 80),
    enrolledCount: index % 10,
    status: "open",
    createdBy: "benchmark",
    createdAt: new Date().toISOString(),
    tags: ["benchmark", "mongodb", `grupo-${index % 10}`]
  };
}

function startResourceSampler(intervalMs) {
  const samples = [];
  const startCpu = process.cpuUsage();
  const startTime = nowMs();
  let lastCpu = process.cpuUsage();
  let lastTime = startTime;

  const timer = setInterval(() => {
    const currentTime = nowMs();
    const currentCpu = process.cpuUsage();
    const deltaUser = currentCpu.user - lastCpu.user;
    const deltaSystem = currentCpu.system - lastCpu.system;
    const deltaMs = currentTime - lastTime;
    const cpuPercent = deltaMs > 0 ? ((deltaUser + deltaSystem) / 1000 / deltaMs) * 100 : 0;
    const memory = process.memoryUsage();

    samples.push({
      elapsedMs: currentTime - startTime,
      cpuPercent,
      rssMb: bytesToMb(memory.rss),
      heapUsedMb: bytesToMb(memory.heapUsed),
      heapTotalMb: bytesToMb(memory.heapTotal),
      externalMb: bytesToMb(memory.external),
      systemFreeMemoryMb: bytesToMb(os.freemem()),
      systemLoad1m: os.loadavg()[0] || 0
    });

    lastCpu = currentCpu;
    lastTime = currentTime;
  }, intervalMs);

  return {
    stop() {
      clearInterval(timer);
      const totalCpu = process.cpuUsage(startCpu);
      const totalMs = nowMs() - startTime;
      return { samples, totalCpu, totalMs };
    }
  };
}

function summarizeResources(resourceRun, eventLoopDelay) {
  const samples = resourceRun.samples;
  const cpuValues = samples.map((item) => item.cpuPercent);
  const rssValues = samples.map((item) => item.rssMb);
  const heapValues = samples.map((item) => item.heapUsedMb);
  const totalCpuMs = (resourceRun.totalCpu.user + resourceRun.totalCpu.system) / 1000;

  return {
    samplesCount: samples.length,
    processCpu: {
      totalUserMs: resourceRun.totalCpu.user / 1000,
      totalSystemMs: resourceRun.totalCpu.system / 1000,
      totalMs: totalCpuMs,
      averagePercent: resourceRun.totalMs > 0 ? (totalCpuMs / resourceRun.totalMs) * 100 : 0,
      sampledAveragePercent: avg(cpuValues),
      sampledPeakPercent: cpuValues.length > 0 ? Math.max(...cpuValues) : 0
    },
    processMemory: {
      averageRssMb: avg(rssValues),
      peakRssMb: rssValues.length > 0 ? Math.max(...rssValues) : bytesToMb(process.memoryUsage().rss),
      averageHeapUsedMb: avg(heapValues),
      peakHeapUsedMb: heapValues.length > 0 ? Math.max(...heapValues) : bytesToMb(process.memoryUsage().heapUsed)
    },
    eventLoop: {
      meanDelayMs: eventLoopDelay.mean / 1e6 || 0,
      maxDelayMs: eventLoopDelay.max / 1e6 || 0,
      p95DelayMs: eventLoopDelay.percentile(95) / 1e6 || 0,
      p99DelayMs: eventLoopDelay.percentile(99) / 1e6 || 0
    },
    samples
  };
}

async function captureMongoStats(db, collectionName) {
  const stats = { available: false };
  try {
    const collectionStats = await db.command({ collStats: collectionName });
    stats.available = true;
    stats.collection = {
      count: collectionStats.count || 0,
      sizeBytes: collectionStats.size || 0,
      avgObjSizeBytes: collectionStats.avgObjSize || 0,
      storageSizeBytes: collectionStats.storageSize || 0,
      totalIndexSizeBytes: collectionStats.totalIndexSize || 0,
      indexSizes: collectionStats.indexSizes || {}
    };
  } catch (error) {
    stats.collectionError = error.message;
  }

  try {
    const serverStatus = await db.admin().serverStatus();
    stats.server = {
      version: serverStatus.version,
      uptimeSeconds: serverStatus.uptime,
      connections: serverStatus.connections,
      opcounters: serverStatus.opcounters,
      mem: serverStatus.mem
    };
  } catch (error) {
    stats.serverError = error.message;
  }

  return stats;
}

async function benchmarkOperation(name, items, worker) {
  const latencies = [];
  let errors = 0;
  const startedAt = nowMs();
  const operationResults = await runWithConcurrency(items, async (item, idx) => {
    const start = nowMs();
    await worker(item, idx);
    latencies.push(nowMs() - start);
    return { ok: true };
  }, CONFIG.concurrency);
  const totalMs = nowMs() - startedAt;
  errors = operationResults.filter((item) => item && item.ok === false).length;
  console.log(`${name}: ${latencies.length} operacoes em ${totalMs.toFixed(2)}ms, erros=${errors}`);
  return summarize(latencies, totalMs, errors);
}

function buildEfficiency(performance, storage) {
  const operations = Object.values(performance).reduce((acc, item) => acc + item.count, 0);
  const totalMs = Object.values(performance).reduce((acc, item) => acc + item.totalMs, 0);
  const weightedLatencyMs = operations > 0
    ? Object.values(performance).reduce((acc, item) => acc + item.avgMs * item.count, 0) / operations
    : 0;

  return {
    totalOperations: operations,
    totalBenchmarkMs: totalMs,
    overallThroughputOps: totalMs > 0 ? (operations / totalMs) * 1000 : 0,
    weightedAverageLatencyMs: weightedLatencyMs,
    bytesPerOperation: operations > 0 ? storage.totalInsertedBytes / operations : 0,
    operationsPerMbInserted: storage.totalInsertedBytes > 0 ? operations / bytesToMb(storage.totalInsertedBytes) : 0
  };
}

function buildCostEstimate(efficiency, storage) {
  const benchmarkHours = efficiency.totalBenchmarkMs / 1000 / 3600;
  const computeCost = benchmarkHours * CONFIG.computeCostPerHourUsd;
  const storageGb = storage.totalInsertedBytes / 1024 / 1024 / 1024;
  const monthlyStorageCost = storageGb * CONFIG.storageCostPerGbMonthUsd;
  const operationCost = (efficiency.totalOperations / 1_000_000) * CONFIG.operationCostPerMillionUsd;
  const estimatedMonthlyCost = (computeCost + operationCost) * CONFIG.monthlyExecutions + monthlyStorageCost;

  return {
    assumptions: {
      monthlyExecutions: CONFIG.monthlyExecutions,
      computeCostPerHourUsd: CONFIG.computeCostPerHourUsd,
      storageCostPerGbMonthUsd: CONFIG.storageCostPerGbMonthUsd,
      operationCostPerMillionUsd: CONFIG.operationCostPerMillionUsd
    },
    singleRun: {
      computeCostUsd: computeCost,
      operationCostUsd: operationCost,
      storageGb,
      storageCostUsdPerMonth: monthlyStorageCost,
      totalCostUsd: computeCost + operationCost + monthlyStorageCost,
      costPerThousandOperationsUsd: efficiency.totalOperations > 0
        ? ((computeCost + operationCost) / efficiency.totalOperations) * 1000
        : 0
    },
    estimatedMonthlyCostUsd: estimatedMonthlyCost
  };
}

async function main() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB || "agendamentos";

  if (!uri) {
    throw new Error("MONGODB_URI nao configurado.");
  }

  const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
  eventLoopDelay.enable();
  const resourceSampler = startResourceSampler(CONFIG.sampleIntervalMs);
  const benchmarkStartedAt = nowMs();

  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const events = db.collection("events_bench");

  await events.deleteMany({});
  await events.createIndex({ code: 1 }, { unique: true });
  await events.createIndex({ status: 1, startAt: 1 });
  await events.createIndex({ category: 1 });

  const ids = Array.from({ length: CONFIG.inserts }, (_, i) => i);
  const readIds = ids.slice(0, Math.min(CONFIG.reads, CONFIG.inserts));
  const updateIds = ids.slice(0, Math.min(CONFIG.updates, CONFIG.inserts));
  const deleteIds = ids.slice(0, Math.min(CONFIG.deletes, CONFIG.inserts));

  const insert = await benchmarkOperation("insert", ids, async (_, idx) => {
    await events.insertOne(buildEventPayload(idx));
  });

  const readByCode = await benchmarkOperation("readByCode", readIds, async (_, idx) => {
    await events.findOne({ code: `EVT-${String(idx).padStart(5, "0")}` });
  });

  const readPaginated = await benchmarkOperation("readPaginated", readIds, async (_, idx) => {
    await events
      .find({ status: "open", category: ["aula", "reuniao", "orientacao", "seminario"][idx % 4] })
      .sort({ startAt: 1 })
      .limit(10)
      .toArray();
  });

  const update = await benchmarkOperation("update", updateIds, async (_, idx) => {
    await events.updateOne(
      { code: `EVT-${String(idx).padStart(5, "0")}` },
      { $set: { location: "Sala 02", updatedAt: new Date().toISOString() }, $inc: { enrolledCount: 1 } }
    );
  });

  const aggregate = await benchmarkOperation("aggregate", Array.from({ length: Math.max(1, Math.floor(CONFIG.reads / 10)) }, (_, i) => i), async () => {
    await events.aggregate([
      { $match: { status: "open" } },
      { $group: { _id: "$category", total: { $sum: 1 }, avgCapacity: { $avg: "$capacity" } } },
      { $sort: { total: -1 } }
    ]).toArray();
  });

  const deleteOp = await benchmarkOperation("delete", deleteIds, async (_, idx) => {
    await events.deleteOne({ code: `EVT-${String(idx).padStart(5, "0")}` });
  });

  const payloadSize = Buffer.from(JSON.stringify(buildEventPayload(1))).length;
  const mongoStats = await captureMongoStats(db, "events_bench");
  const resourceRun = resourceSampler.stop();
  eventLoopDelay.disable();

  const storage = {
    averageDocumentBytes: payloadSize,
    totalInsertedBytes: payloadSize * CONFIG.inserts,
    collectionSizeBytes: mongoStats.collection?.sizeBytes || 0,
    collectionStorageSizeBytes: mongoStats.collection?.storageSizeBytes || 0,
    indexSizeBytes: mongoStats.collection?.totalIndexSizeBytes || 0,
    remainingDocuments: await events.countDocuments()
  };

  const performance = {
    insert,
    readByCode,
    readPaginated,
    update,
    aggregate,
    delete: deleteOp
  };
  const efficiency = buildEfficiency(performance, storage);
  const cost = buildCostEstimate(efficiency, storage);
  const resources = summarizeResources(resourceRun, eventLoopDelay);

  const results = {
    timestamp: new Date().toISOString(),
    durationMs: nowMs() - benchmarkStartedAt,
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuModel: os.cpus()[0]?.model || "unknown",
      cpuCores: os.cpus().length,
      totalMemoryMb: bytesToMb(os.totalmem())
    },
    config: CONFIG,
    storage,
    performance,
    resources,
    efficiency,
    cost,
    mongo: mongoStats
  };

  const outputPath = path.join(__dirname, "..", "data", "results.json");
  fs.writeFileSync(outputPath, JSON.stringify(results, null, 2));

  console.log("Benchmark concluido. Resultados detalhados em data/results.json");
  await client.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

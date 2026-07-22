import json
from pathlib import Path

import matplotlib.pyplot as plt

BASE_DIR = Path(__file__).resolve().parents[1]
DATA_FILE = BASE_DIR / "data" / "results.json"
VULN_FILE = BASE_DIR / "data" / "vulnerability.json"
REPORTS_DIR = BASE_DIR / "reports"

REPORTS_DIR.mkdir(parents=True, exist_ok=True)

with DATA_FILE.open("r", encoding="utf-8") as file:
    results = json.load(file)

with VULN_FILE.open("r", encoding="utf-8") as file:
    vuln = json.load(file)

OPERATION_KEYS = [key for key in ["insert", "readByCode", "readPaginated", "update", "aggregate", "delete"] if key in results["performance"]]
OPERATION_LABELS = {
    "insert": "Insert",
    "readByCode": "Read por codigo",
    "readPaginated": "Read paginado",
    "update": "Update",
    "aggregate": "Aggregate",
    "delete": "Delete",
}

perf = results["performance"]
labels = [OPERATION_LABELS.get(key, key) for key in OPERATION_KEYS]


def fmt_number(value, decimals=2):
    if value is None:
        return "0"
    return f"{value:,.{decimals}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def add_value_labels(ax, values, decimals=1, suffix=""):
    if not values:
        return
    max_value = max(values) if max(values) > 0 else 1
    for bar, value in zip(ax.patches, values):
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            bar.get_height() + max_value * 0.015,
            f"{fmt_number(value, decimals)}{suffix}",
            ha="center",
            va="bottom",
            fontsize=8,
            color="#333333",
            rotation=0,
        )


def add_value_labels_h(ax, values, decimals=1, suffix=""):
    if not values:
        return
    max_value = max(values) if max(values) > 0 else 1
    for bar, value in zip(ax.patches, values):
        ax.text(
            bar.get_width() + max_value * 0.015,
            bar.get_y() + bar.get_height() / 2,
            f"{fmt_number(value, decimals)}{suffix}",
            ha="left",
            va="center",
            fontsize=8,
            color="#333333",
        )


def save_bar_chart(filename, title, ylabel, values, color="#1b1b1b", decimals=1, suffix=""):
    fig, ax = plt.subplots(figsize=(10, 5))
    ax.bar(labels, values, color=color, alpha=0.86)
    add_value_labels(ax, values, decimals, suffix)
    ax.set_ylabel(ylabel)
    ax.set_title(title)
    ax.tick_params(axis="x", rotation=20)
    ax.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(REPORTS_DIR / filename, dpi=160)
    plt.close(fig)


throughput = [perf[key].get("throughputOps", 0) for key in OPERATION_KEYS]
save_bar_chart(
    "throughput.png",
    "MongoDB - Throughput por operacao",
    "Throughput (ops/s)",
    throughput,
    color="#1b1b1b",
)

p95_latency = [perf[key].get("p95Ms", 0) for key in OPERATION_KEYS]
save_bar_chart(
    "latency.png",
    "MongoDB - Latencia p95 por operacao",
    "Latencia p95 (ms)",
    p95_latency,
    color="#c47f33",
)

fig, ax = plt.subplots(figsize=(10, 5.5))
percentiles = ["p50Ms", "p75Ms", "p90Ms", "p95Ms", "p99Ms"]
for percentile_name in percentiles:
    ax.plot(
        labels,
        [perf[key].get(percentile_name, 0) for key in OPERATION_KEYS],
        marker="o",
        linewidth=2,
        label=percentile_name.replace("Ms", ""),
    )
ax.set_ylabel("Latencia (ms)")
ax.set_title("MongoDB - Distribuicao de latencia por percentil")
ax.tick_params(axis="x", rotation=20)
ax.grid(axis="y", alpha=0.25)
ax.legend()
fig.tight_layout()
fig.savefig(REPORTS_DIR / "latency_percentiles.png", dpi=160)
plt.close(fig)

error_rates = [perf[key].get("errorRatePercent", 0) for key in OPERATION_KEYS]
save_bar_chart(
    "error_rate.png",
    "MongoDB - Taxa de erro por operacao",
    "Taxa de erro (%)",
    error_rates,
    color="#9d2c2c",
    decimals=3,
    suffix="%",
)

storage = results.get("storage", {})
storage_labels = [
    "Doc medio",
    "Total inserido",
    "Collection",
    "Storage",
    "Indices",
]
storage_values_kb = [
    storage.get("averageDocumentBytes", 0) / 1024,
    storage.get("totalInsertedBytes", 0) / 1024,
    storage.get("collectionSizeBytes", 0) / 1024,
    storage.get("collectionStorageSizeBytes", 0) / 1024,
    storage.get("indexSizeBytes", 0) / 1024,
]
fig, ax = plt.subplots(figsize=(9, 5))
ax.bar(storage_labels, storage_values_kb, color="#3a7d44", alpha=0.86)
add_value_labels(ax, storage_values_kb, decimals=2, suffix=" KB")
ax.set_ylabel("Tamanho (KB)")
ax.set_title("MongoDB - Armazenamento e indices")
ax.grid(axis="y", alpha=0.25)
fig.tight_layout()
fig.savefig(REPORTS_DIR / "storage.png", dpi=160)
plt.close(fig)

resources = results.get("resources", {})
resource_cpu = resources.get("processCpu", {})
resource_memory = resources.get("processMemory", {})
resource_event_loop = resources.get("eventLoop", {})
resource_labels = [
    "CPU media (%)",
    "CPU pico (%)",
    "RSS medio (MB)",
    "RSS pico (MB)",
    "Heap medio (MB)",
    "Heap pico (MB)",
    "Event loop p95 (ms)",
]
resource_values = [
    resource_cpu.get("sampledAveragePercent", resource_cpu.get("averagePercent", 0)),
    resource_cpu.get("sampledPeakPercent", 0),
    resource_memory.get("averageRssMb", 0),
    resource_memory.get("peakRssMb", 0),
    resource_memory.get("averageHeapUsedMb", 0),
    resource_memory.get("peakHeapUsedMb", 0),
    resource_event_loop.get("p95DelayMs", 0),
]
fig, ax = plt.subplots(figsize=(10, 5.5))
ax.barh(resource_labels, resource_values, color="#284b63", alpha=0.9)
add_value_labels_h(ax, resource_values, decimals=2)
ax.set_title("MongoDB - Consumo de recursos do processo")
ax.grid(axis="x", alpha=0.25)
fig.tight_layout()
fig.savefig(REPORTS_DIR / "resources.png", dpi=160)
plt.close(fig)

samples = resources.get("samples", [])
if samples:
    fig, ax1 = plt.subplots(figsize=(10, 5))
    x = [sample.get("elapsedMs", 0) / 1000 for sample in samples]
    cpu = [sample.get("cpuPercent", 0) for sample in samples]
    rss = [sample.get("rssMb", 0) for sample in samples]
    ax1.plot(x, cpu, color="#c47f33", label="CPU (%)", linewidth=2)
    ax1.set_xlabel("Tempo (s)")
    ax1.set_ylabel("CPU (%)", color="#c47f33")
    ax1.tick_params(axis="y", labelcolor="#c47f33")
    ax1.grid(axis="y", alpha=0.25)
    ax2 = ax1.twinx()
    ax2.plot(x, rss, color="#284b63", label="RSS (MB)", linewidth=2)
    ax2.set_ylabel("RSS (MB)", color="#284b63")
    ax2.tick_params(axis="y", labelcolor="#284b63")
    fig.suptitle("MongoDB - CPU e memoria ao longo do benchmark")
    fig.tight_layout()
    fig.savefig(REPORTS_DIR / "resource_timeline.png", dpi=160)
    plt.close(fig)

cost = results.get("cost", {})
single_run = cost.get("singleRun", {})
cost_labels = ["Compute", "Operacoes", "Storage mensal"]
cost_values = [
    single_run.get("computeCostUsd", 0),
    single_run.get("operationCostUsd", 0),
    single_run.get("storageCostUsdPerMonth", 0),
]
fig, ax = plt.subplots(figsize=(8, 5))
ax.bar(cost_labels, cost_values, color="#6d597a", alpha=0.88)
add_value_labels(ax, cost_values, decimals=6, suffix=" USD")
ax.set_ylabel("Custo estimado (USD)")
ax.set_title("MongoDB - Estimativa de custo por execucao")
ax.grid(axis="y", alpha=0.25)
fig.tight_layout()
fig.savefig(REPORTS_DIR / "cost.png", dpi=160)
plt.close(fig)

efficiency = results.get("efficiency", {})
efficiency_labels = [
    "Throughput geral (ops/s)",
    "Latencia ponderada (ms)",
    "Ops por MB inserido",
    "Bytes por operacao",
]
efficiency_values = [
    efficiency.get("overallThroughputOps", 0),
    efficiency.get("weightedAverageLatencyMs", 0),
    efficiency.get("operationsPerMbInserted", 0),
    efficiency.get("bytesPerOperation", 0),
]
fig, ax = plt.subplots(figsize=(9, 5))
ax.barh(efficiency_labels, efficiency_values, color="#2a9d8f", alpha=0.88)
add_value_labels_h(ax, efficiency_values, decimals=2)
ax.set_title("MongoDB - Indicadores de eficiencia")
ax.grid(axis="x", alpha=0.25)
fig.tight_layout()
fig.savefig(REPORTS_DIR / "efficiency.png", dpi=160)
plt.close(fig)

security_items = vuln.get("items", [])
security_labels = [item["label"] for item in security_items]
security_scores = [item["score"] for item in security_items]
fig, ax = plt.subplots(figsize=(9, 4.5))
ax.barh(security_labels, security_scores, color="#264653", alpha=0.9)
add_value_labels_h(ax, security_scores, decimals=2)
ax.set_xlim(0, 1.15)
ax.set_xlabel("Score (0 = nao, 0.5 = desconhecido, 1 = sim)")
ax.set_title("MongoDB - Checklist de vulnerabilidade")
fig.tight_layout()
fig.savefig(REPORTS_DIR / "security.png", dpi=160)
plt.close(fig)

summary_html = f"""<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Relatorio de Benchmark MongoDB</title>
  <style>
    body {{ font-family: Arial, sans-serif; margin: 32px; color: #222; }}
    h1, h2 {{ color: #1b1b1b; }}
    table {{ border-collapse: collapse; width: 100%; margin-bottom: 24px; }}
    th, td {{ border: 1px solid #ddd; padding: 8px; text-align: left; }}
    th {{ background: #f2f2f2; }}
    .grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 18px; }}
    img {{ width: 100%; border: 1px solid #eee; }}
    .metric {{ background: #f8f9fa; padding: 12px; border-left: 4px solid #2a9d8f; margin-bottom: 8px; }}
  </style>
</head>
<body>
  <h1>Relatorio de Benchmark MongoDB</h1>
  <p><strong>Gerado em:</strong> {results.get('timestamp', '-')}</p>
  <h2>Resumo executivo</h2>
  <div class="metric">Operacoes totais: {fmt_number(efficiency.get('totalOperations', 0), 0)}</div>
  <div class="metric">Throughput geral: {fmt_number(efficiency.get('overallThroughputOps', 0), 2)} ops/s</div>
  <div class="metric">Latencia media ponderada: {fmt_number(efficiency.get('weightedAverageLatencyMs', 0), 2)} ms</div>
  <div class="metric">CPU media amostrada: {fmt_number(resource_cpu.get('sampledAveragePercent', resource_cpu.get('averagePercent', 0)), 2)}%</div>
  <div class="metric">RSS pico: {fmt_number(resource_memory.get('peakRssMb', 0), 2)} MB</div>
  <div class="metric">Custo mensal estimado: US$ {fmt_number(cost.get('estimatedMonthlyCostUsd', 0), 6)}</div>

  <h2>Performance por operacao</h2>
  <table>
    <tr><th>Operacao</th><th>Qtd.</th><th>Throughput</th><th>Media</th><th>p95</th><th>p99</th><th>Erros</th></tr>
    {''.join(f"<tr><td>{OPERATION_LABELS.get(key, key)}</td><td>{perf[key].get('count', 0)}</td><td>{fmt_number(perf[key].get('throughputOps', 0), 2)} ops/s</td><td>{fmt_number(perf[key].get('avgMs', 0), 2)} ms</td><td>{fmt_number(perf[key].get('p95Ms', 0), 2)} ms</td><td>{fmt_number(perf[key].get('p99Ms', 0), 2)} ms</td><td>{perf[key].get('errors', 0)}</td></tr>" for key in OPERATION_KEYS)}
  </table>

  <h2>Graficos</h2>
  <div class="grid">
    <img src="throughput.png" alt="Throughput">
    <img src="latency.png" alt="Latencia p95">
    <img src="latency_percentiles.png" alt="Percentis de latencia">
    <img src="resources.png" alt="Recursos">
    <img src="resource_timeline.png" alt="Linha temporal de recursos">
    <img src="storage.png" alt="Armazenamento">
    <img src="efficiency.png" alt="Eficiencia">
    <img src="cost.png" alt="Custo">
    <img src="security.png" alt="Seguranca">
  </div>
</body>
</html>
"""

(REPORTS_DIR / "benchmark_report.html").write_text(summary_html, encoding="utf-8")

print("Graficos e relatorio gerados em reports/")

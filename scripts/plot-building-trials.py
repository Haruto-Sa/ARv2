"""Usage: python plot-building-trials.py trials.json results.png  (matplotlib required)."""

import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt


def plot(trials, output):
    fig, axes = plt.subplots(4, 3, figsize=(13, 13), layout="constrained")
    metrics = [
        ("ready", "initMs", "Initialization (s)", 0.001),
        ("aligned", "alignmentMs", "Alignment (s)", 0.001),
        ("validation", "fractionShort", "Held-out error (% short side)", 100),
        ("observation", "positionErrorM", "Measured position error (m)", 1),
        ("pose", "fps", "Frame rate (FPS)", 1),
        ("observation", "scaleError", "Measured scale error (%)", 100),
        ("recovered", "ms", "Tracking recovery (s)", 0.001),
        ("orb-candidate", "automaticMs", "Automatic candidate (s)", 0.001),
        ("validation", "maxDriftPx", "Drift from first check (px)", 1),
        ("pose", "frameMs", "Frame interval (ms)", 1),
        ("orb-candidate", "processingMs", "Recognition processing (ms)", 1),
    ]
    def trial_group(trial):
        method = trial["method"] + (" (camera)" if trial.get("registration") == "camera" else "")
        return trial["site"], method

    groups = sorted({trial_group(t) for t in trials})
    for ax, (event, key, title, scale) in zip(axes.flat, metrics):
        for i, group in enumerate(groups):
            for trial in trials:
                if trial_group(trial) != group:
                    continue
                samples = [
                    e[key] * scale
                    for e in trial["events"]
                    if e["event"] == event and isinstance(e.get(key), (int, float))
                ]
                if samples:
                    ax.scatter([i] * len(samples), samples, s=7, alpha=0.45)
        ax.set_title(title)
    success = axes.flat[-1]
    for i, group in enumerate(groups):
        rows = [t for t in trials if trial_group(t) == group]
        attempted = [
            t for t in rows if any(e["event"] == "attempt" for e in t["events"])
        ]
        if attempted:
            success.bar(
                i,
                sum(
                    next((e["event"] == "aligned" for e in reversed(t["events"])
                          if e["event"] in ("aligned", "alignment-invalid")), False) for t in attempted
                )
                / len(attempted),
            )
    success.set_ylim(0, 1.05)
    success.set_title("Trials aligned / trials attempted")
    for ax in axes.flat:
        ax.set_xticks(range(len(groups)), [f"{s}/{m}" for s, m in groups], rotation=24)
        ax.grid(axis="y", alpha=0.25)
    fig.savefig(output, dpi=150)
    plt.close(fig)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    plot(json.loads(args.input.read_text()), args.output)

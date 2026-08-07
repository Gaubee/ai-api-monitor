// In-memory state: ProbeTargets + per-target sample ring buffers.
//
// Two sources, cleanly separated:
//   1. Manual targets — from ~/.ai-api-monitor/config.toml, fully persisted.
//      These are the ONLY targets written to config.toml.
//   2. Agent targets — auto-discovered from agent configs at runtime.
//      They live in memory only; enabled/paused/intervals are NOT persisted.
//      Restart resets them to defaults (enabled=false).

import type {
  ProbeTarget,
  Sample,
  ProbeTargetInput,
  ProbeResult,
  ProbeDetail,
  AgentProvider,
} from "@api-monitor/shared";
import { MAX_SAMPLES } from "@api-monitor/shared";
import { loadConfig, saveConfig, clampInterval } from "./config.ts";
import { loadAllAgentProviders } from "./agents/index.ts";
import { hub } from "./ws.ts";

export interface TargetState {
  target: ProbeTarget;
  samples: Sample[];
  probed: boolean;
  lastOk: boolean;
  lastLatencyMs: number;
  lastAtMs: number;
  consecutiveFailures: number;
  probeCount: number;
  lastProbe: ProbeDetail | null;
}

class Store {
  private states = new Map<string, TargetState>();
  private agentProviders: AgentProvider[] = [];

  constructor() {
    this.reload();
  }

  reload(): void {
    this.agentProviders = loadAllAgentProviders();
    const stored = loadConfig();

    this.states.clear();

    // 1. Load manual targets from config.toml (the only persisted source).
    for (const s of stored) {
      if (s.source !== "manual") continue; // ignore legacy codex/agent entries
      const target = this.resolveManualStored(s);
      if (target) this.states.set(target.id, this.freshState(target));
    }

    // 2. Auto-discover agent targets (memory only, not persisted).
    for (const ap of this.agentProviders) {
      const models = ap.models.length > 0 ? ap.models : ["default"];
      for (const model of models) {
        const targetId = `${ap.agentId}::${ap.name}::${model}`;
        if (this.states.has(targetId)) continue;
        this.states.set(
          targetId,
          this.freshState({
            id: targetId,
            source: "agent",
            providerName: `${ap.agentName}/${ap.name}`,
            baseUrl: ap.baseUrl,
            apiKey: ap.apiKey,
            model,
            onSuccessSec: 300,
            onFailSec: 30,
            enabled: false,
            paused: false,
            chartPeriod: "inherit",
          }),
        );
      }
    }
  }

  private resolveManualStored(s: ReturnType<typeof loadConfig>[number]): ProbeTarget | null {
    return {
      id: s.id,
      source: "manual",
      providerName: s.providerName,
      baseUrl: s.baseUrl ?? "",
      apiKey: s.apiKey ?? "",
      model: s.model,
      onSuccessSec: clampInterval(s.onSuccessSec ?? 300),
      onFailSec: clampInterval(s.onFailSec ?? 30),
      enabled: s.enabled ?? true,
      paused: s.paused ?? false,
      chartPeriod: (s.chartPeriod ?? "inherit") as ProbeTarget["chartPeriod"],
    };
  }

  private freshState(target: ProbeTarget): TargetState {
    return {
      target,
      samples: [],
      probed: false,
      lastOk: false,
      lastLatencyMs: -1,
      lastAtMs: 0,
      consecutiveFailures: 0,
      probeCount: 0,
      lastProbe: null,
    };
  }

  list(): ProbeTarget[] {
    return [...this.states.values()].map((s) => s.target);
  }

  getAgentProviders(): AgentProvider[] {
    return this.agentProviders;
  }

  get(id: string): TargetState | undefined {
    return this.states.get(id);
  }

  history(id: string): Sample[] {
    return this.states.get(id)?.samples ?? [];
  }

  create(input: ProbeTargetInput): ProbeTarget {
    // User-created targets are always persisted — even if the provider was
    // discovered from an agent config. The user explicitly chose this
    // provider + model + intervals, so it's their config. baseUrl/apiKey
    // are resolved from the live agent provider at create time.
    let baseUrl = input.baseUrl ?? "";
    let apiKey = input.apiKey ?? "";
    if (input.source === "agent") {
      const ap = this.agentProviders.find((p) => `${p.agentName}/${p.name}` === input.providerName);
      baseUrl = ap?.baseUrl ?? baseUrl;
      apiKey = ap?.apiKey ?? apiKey;
    }
    // Use a unique id with timestamp to avoid clashing with auto-discovered targets.
    const id = `manual::${input.providerName}::${input.model}::${Date.now()}`;
    const target: ProbeTarget = {
      id,
      source: "manual", // User-created → always manual (persisted).
      providerName: input.providerName,
      baseUrl,
      apiKey,
      model: input.model,
      onSuccessSec: clampInterval(input.onSuccessSec),
      onFailSec: clampInterval(input.onFailSec),
      enabled: input.enabled,
      paused: input.paused,
      chartPeriod: input.chartPeriod,
    };
    this.states.set(id, this.freshState(target));
    this.persist();
    hub.broadcastTargetsChanged();
    return target;
  }

  update(id: string, input: ProbeTargetInput): ProbeTarget | null {
    const state = this.states.get(id);
    if (!state) return null;
    const t = state.target;
    if (t.source === "manual") {
      t.providerName = input.providerName;
      t.baseUrl = input.baseUrl ?? "";
      t.apiKey = input.apiKey ?? "";
    }
    t.model = input.model;
    t.onSuccessSec = clampInterval(input.onSuccessSec);
    t.onFailSec = clampInterval(input.onFailSec);
    t.enabled = input.enabled;
    t.paused = input.paused;
    t.chartPeriod = input.chartPeriod;
    if (t.source === "manual") this.persist();
    hub.broadcastTargetsChanged();
    return t;
  }

  toggle(id: string): ProbeTarget | null {
    const state = this.states.get(id);
    if (!state) return null;
    state.target.enabled = !state.target.enabled;
    if (state.target.source === "manual") this.persist();
    hub.broadcastTargetsChanged();
    return state.target;
  }

  togglePause(id: string): ProbeTarget | null {
    const state = this.states.get(id);
    if (!state) return null;
    state.target.paused = !state.target.paused;
    if (state.target.source === "manual") this.persist();
    hub.broadcastTargetsChanged();
    return state.target;
  }

  remove(id: string): boolean {
    const state = this.states.get(id);
    if (!state) return false;
    if (state.target.source === "agent") {
      // Agent targets can't be deleted — disable in memory only.
      state.target.enabled = false;
      hub.broadcastTargetsChanged();
      return true;
    }
    const existed = this.states.delete(id);
    if (existed) {
      this.persist();
      hub.broadcastTargetsChanged();
    }
    return existed;
  }

  recordResult(
    id: string,
    ok: boolean,
    status: number,
    latencyMs: number,
    reason: string,
  ): ProbeResult | null {
    const state = this.states.get(id);
    if (!state) return null;
    const at = Date.now();
    state.samples.push({ t: at, ok, latencyMs });
    if (state.samples.length > MAX_SAMPLES) {
      state.samples = state.samples.slice(state.samples.length - MAX_SAMPLES);
    }
    state.probed = true;
    state.lastOk = ok;
    state.lastLatencyMs = latencyMs;
    state.lastAtMs = at;
    state.consecutiveFailures = ok ? 0 : state.consecutiveFailures + 1;
    state.probeCount += 1;
    return { targetId: id, ok, status, latencyMs, at, reason };
  }

  recordLastProbe(id: string, detail: ProbeDetail): void {
    const state = this.states.get(id);
    if (state) state.lastProbe = detail;
  }

  getLastProbe(id: string): ProbeDetail | null {
    return this.states.get(id)?.lastProbe ?? null;
  }

  nextIntervalMs(id: string): number {
    const state = this.states.get(id);
    if (!state) return 60_000;
    const recent = state.samples.slice(-3);
    const allOk = recent.length === 3 && recent.every((s) => s.ok);
    return (allOk ? state.target.onSuccessSec : state.target.onFailSec) * 1000;
  }

  listStatus() {
    return [...this.states.values()].map((s) => ({
      target: s.target,
      probed: s.probed,
      lastOk: s.lastOk,
      lastLatencyMs: s.lastLatencyMs,
      lastAtMs: s.lastAtMs,
      consecutiveFailures: s.consecutiveFailures,
      probeCount: s.probeCount,
    }));
  }

  /// Persist ONLY manual targets to config.toml.
  /// Agent targets are runtime-only — never written to disk.
  private persist(): void {
    saveConfig(this.list().filter((t) => t.source === "manual"));
  }
}

export const store = new Store();

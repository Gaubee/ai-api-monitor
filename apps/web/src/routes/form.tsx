import { useState, useEffect, useMemo } from "react";
import {
  TextInput,
  PasswordInput,
  NumberInput,
  Toggle,
  Button,
  ContentSwitcher,
  Switch,
  Tile,
  FormGroup,
} from "@carbon/react";
import { ArrowLeft as BackIcon } from "@carbon/icons-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useWall } from "../lib/ws.ts";
import { api } from "../lib/api.ts";
import { ProviderCombobox } from "../components/ProviderCombobox.tsx";
import {
  STANDARD_LIST,
  inferStandard,
  type ProbeTargetInput,
  type AgentProvider,
  type Standard,
} from "@api-monitor/shared";

/// provider 唯一标识（含 baseUrl 消歧）。
function providerValue(p: AgentProvider): string {
  return `${p.agentName}/${p.name}/${p.baseUrl}`;
}

export function FormPage() {
  const wall = useWall();
  const navigate = useNavigate();
  const search = useSearch({ from: "/form" });
  const editId = search.id;

  const editing = useMemo(
    () => (editId ? wall.statuses.find((s) => s.target.id === editId)?.target : undefined),
    [editId, wall.statuses],
  );

  // ── form state ──
  const [source, setSource] = useState<"manual" | "agent">("manual");
  const [providerName, setProviderName] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [standard, setStandard] = useState<Standard>("openai-responses");
  const [onSuccessSec, setOnSuccessSec] = useState(300);
  const [onFailSec, setOnFailSec] = useState(30);
  const [enabled, setEnabled] = useState(true);
  const [paused, setPaused] = useState(false);
  const [chartPeriod, setChartPeriod] = useState("inherit");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // backfill from editing target
  useEffect(() => {
    if (!editing) return;
    setSource(editing.source as "manual" | "agent");
    setProviderName(editing.providerName);
    setBaseUrl(editing.baseUrl);
    setApiKey(editing.apiKey);
    setModel(editing.model);
    setStandard(editing.standard);
    setOnSuccessSec(editing.onSuccessSec);
    setOnFailSec(editing.onFailSec);
    setEnabled(editing.enabled);
    setPaused(editing.paused);
    setChartPeriod(editing.chartPeriod ?? "inherit");
  }, [editing]);

  // 选 agent provider 时自动预填 standard
  useEffect(() => {
    if (source !== "agent") return;
    const found = wall.agentProviders.find((p) => providerValue(p) === providerName);
    if (found) setStandard(inferStandard(found.kind, found.agentId));
  }, [providerName, source, wall.agentProviders]);

  // model 建议
  const availableModels = useMemo(() => {
    if (source !== "agent") return [];
    const found = wall.agentProviders.find((p) => providerValue(p) === providerName);
    return found?.models ?? [];
  }, [providerName, source, wall.agentProviders]);

  const isReadOnly = !!editing && editing.source !== "manual";

  const input: ProbeTargetInput = {
    source,
    providerName: providerName.trim(),
    baseUrl: baseUrl.trim(),
    apiKey: apiKey.trim(),
    model: model.trim(),
    standard,
    onSuccessSec: Math.max(5, Math.min(3600, onSuccessSec)),
    onFailSec: Math.max(5, Math.min(3600, onFailSec)),
    enabled,
    paused,
    chartPeriod: chartPeriod as ProbeTargetInput["chartPeriod"],
  };

  const canSave = providerName.trim().length > 0 && model.trim().length > 0;

  async function handleSave() {
    setSaving(true);
    setError("");
    try {
      if (editId) await api.update(editId, input);
      else await api.create(input);
      void navigate({ to: "/config" });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  return (
    <div style={{ maxWidth: "40rem" }}>
      {/* ── Header ── */}
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "1.5rem" }}>
        <Button
          kind="ghost"
          size="sm"
          renderIcon={BackIcon}
          onClick={() => navigate({ to: "/config" })}
        >
          Back
        </Button>
        <h1 style={{ fontSize: "1.5rem", fontWeight: 600, margin: 0 }}>
          {editId ? "Edit Target" : "New Target"}
        </h1>
      </div>

      {/* ── Source 选择 ── */}
      {!editId && (
        <FormGroup legendText="Source" style={{ marginBottom: "1rem" }}>
          <ContentSwitcher
            selectedIndex={source === "manual" ? 0 : 1}
            onChange={(e) => {
              setSource((e.index ?? 0) === 0 ? "manual" : "agent");
              setProviderName("");
              setModel("");
            }}
          >
            <Switch name="manual" text="Manual" />
            <Switch name="agent" text="Agent" />
          </ContentSwitcher>
        </FormGroup>
      )}

      <Tile style={{ padding: "1.5rem" }}>
        {/* ── Provider ── */}
        {source === "agent" && !editId ? (
          <ProviderCombobox
            providers={wall.agentProviders}
            value={providerName}
            onChange={(v) => {
              setProviderName(v);
            }}
          />
        ) : (
          <TextInput
            id="provider"
            labelText="Provider"
            value={providerName}
            onChange={(e) => setProviderName(e.target.value)}
            placeholder="My-OpenAI"
            disabled={isReadOnly}
          />
        )}

        {/* ── Connection (manual only) ── */}
        {source === "manual" && (
          <>
            <TextInput
              id="baseUrl"
              labelText="Base URL"
              style={{ marginTop: "1rem" }}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
            />
            <PasswordInput
              id="apiKey"
              labelText="API Key"
              style={{ marginTop: "1rem" }}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
            />
          </>
        )}

        {/* ── Model ── */}
        <TextInput
          id="model"
          labelText="Model"
          style={{ marginTop: "1rem" }}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="gpt-4o-mini"
        />
        {availableModels.length > 0 && (
          <div style={{ display: "flex", gap: "0.25rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
            {[...new Set(availableModels)].slice(0, 6).map((m) => (
              <Button key={m} size="sm" kind="ghost" onClick={() => setModel(m)}>
                {m}
              </Button>
            ))}
          </div>
        )}

        {/* ── Schedule ── */}
        <FormGroup legendText="Schedule" style={{ marginTop: "1.5rem" }}>
          <div style={{ display: "flex", gap: "1rem" }}>
            <NumberInput
              id="onSuccess"
              label="On Success (sec)"
              value={onSuccessSec}
              onChange={(_, state) => {
                if (state?.value !== undefined) setOnSuccessSec(Number(state.value) || 300);
              }}
              min={5}
              max={3600}
            />
            <NumberInput
              id="onFail"
              label="On Fail (sec)"
              value={onFailSec}
              onChange={(_, state) => {
                if (state?.value !== undefined) setOnFailSec(Number(state.value) || 30);
              }}
              min={5}
              max={3600}
            />
          </div>
        </FormGroup>

        {/* ── API Standard ── */}
        <FormGroup legendText="API Standard" style={{ marginTop: "1.5rem" }}>
          <ContentSwitcher
            selectedIndex={STANDARD_LIST.findIndex((s) => s.value === standard)}
            onChange={(e) => {
              const idx = e.index ?? 0;
              if (STANDARD_LIST[idx]) setStandard(STANDARD_LIST[idx].value);
            }}
          >
            {STANDARD_LIST.map((s) => (
              <Switch key={s.value} name={s.value} text={s.label} />
            ))}
          </ContentSwitcher>
        </FormGroup>

        {/* ── Chart Window ── */}
        <FormGroup legendText="Chart Time Window" style={{ marginTop: "1.5rem" }}>
          <ContentSwitcher
            selectedIndex={["inherit", "1h", "3h", "12h", "1d", "3d", "7d"].indexOf(chartPeriod)}
            onChange={(e) => {
              const periods = ["inherit", "1h", "3h", "12h", "1d", "3d", "7d"];
              const idx = e.index ?? 0;
              if (periods[idx]) setChartPeriod(periods[idx]);
            }}
          >
            {["inherit", "1h", "3h", "12h", "1d", "3d", "7d"].map((p) => (
              <Switch key={p} name={p} text={p === "inherit" ? "Global" : p} />
            ))}
          </ContentSwitcher>
        </FormGroup>

        {/* ── Visibility ── */}
        <div style={{ marginTop: "1.5rem" }}>
          <Toggle
            id="enabled"
            toggled={enabled}
            onToggle={(v) => setEnabled(v)}
            labelA="hidden"
            labelB="visible"
            labelText="Wall visibility"
          />
        </div>

        {/* ── Error ── */}
        {error && (
          <Tile style={{ marginTop: "1rem", backgroundColor: "var(--cds-background-error)" }}>
            <span style={{ color: "var(--cds-text-error)" }}>{error}</span>
          </Tile>
        )}
      </Tile>

      {/* ── Actions ── */}
      <div
        style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "1rem" }}
      >
        <Button kind="secondary" onClick={() => navigate({ to: "/config" })}>
          Cancel
        </Button>
        <Button disabled={!canSave || saving} onClick={handleSave}>
          {saving ? "Saving…" : editId ? "Save Changes" : "Create Target"}
        </Button>
      </div>
    </div>
  );
}

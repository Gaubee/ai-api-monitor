import { useMemo } from "react";
import { ComboBox } from "@carbon/react";
import type { AgentProvider } from "@api-monitor/shared";

interface ProviderComboboxProps {
  providers: AgentProvider[];
  value: string;
  onChange: (value: string) => void;
}

/// provider 的唯一标识（含 baseUrl 消歧，应对同名 provider）。
function providerValue(p: AgentProvider): string {
  return `${p.agentName}/${p.name}/${p.baseUrl}`;
}

export function ProviderCombobox({ providers, value, onChange }: ProviderComboboxProps) {
  const items = useMemo(() => providers, [providers]);

  const selectedItem = useMemo(
    () => items.find((p) => providerValue(p) === value) ?? null,
    [items, value],
  );

  return (
    <ComboBox
      id="provider-select"
      items={items}
      itemToString={(p: AgentProvider | null) => (p ? `${p.agentName} / ${p.name}` : "")}
      selectedItem={selectedItem}
      onChange={(e: { selectedItem: AgentProvider | null | undefined }) => {
        const p = e.selectedItem;
        onChange(p ? providerValue(p) : "");
      }}
      placeholder="Select a provider…"
      titleText="Provider"
    />
  );
}

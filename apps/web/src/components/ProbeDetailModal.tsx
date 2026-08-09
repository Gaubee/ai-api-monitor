import { Modal, Tag, CodeSnippet } from "@carbon/react";
import type { ProbeDetail } from "@api-monitor/shared";
import { fmtTime, fmtLatency } from "../lib/utils.ts";

interface ProbeDetailModalProps {
  open: boolean;
  detail: ProbeDetail | null;
  /** 卡片标题（providerName），作为 Modal 主标题展示完整内容（不被省略）。 */
  title?: string;
  /** model 名，作为 Modal label 副标题。 */
  subtitle?: string;
  onClose: () => void;
}

export function ProbeDetailModal({
  open,
  detail,
  title,
  subtitle,
  onClose,
}: ProbeDetailModalProps) {
  // open=false 时完全不渲染，避免 Modal 容器撑大父级布局高度。
  if (!open || !detail) {
    return null;
  }

  return (
    <Modal
      open={open}
      onRequestClose={onClose}
      passiveModal
      modalHeading={title || "Probe Detail"}
      modalLabel={subtitle || `${detail.method} ${detail.url}`}
    >
      {/* ── 状态摘要 ── */}
      <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem", flexWrap: "wrap" }}>
        <Tag type={detail.ok ? "green" : "red"} size="sm">
          {detail.ok ? "OK" : "FAIL"}
        </Tag>
        <Tag type="gray" size="sm">
          HTTP {detail.status}
        </Tag>
        <Tag type="gray" size="sm">
          {fmtLatency(detail.latencyMs)}
        </Tag>
        <Tag type="gray" size="sm">
          {fmtTime(detail.at)}
        </Tag>
        {detail.reason && (
          <Tag type="red" size="sm">
            {detail.reason}
          </Tag>
        )}
      </div>

      {/* ── 请求 URL ── */}
      <Section title={`${detail.method} ${detail.url}`}>
        <CodeSnippet type="single">{detail.url}</CodeSnippet>
      </Section>

      {/* ── 请求头 ── */}
      <Section title="Request Headers">
        <CodeSnippet type="multi">{JSON.stringify(detail.requestHeaders, null, 2)}</CodeSnippet>
      </Section>

      {/* ── 请求体 ── */}
      <Section title="Request Body">
        <CodeSnippet type="multi">{prettyJson(detail.requestBody)}</CodeSnippet>
      </Section>

      {/* ── 响应体 ── */}
      <Section title="Response Body">
        <CodeSnippet type="multi">{prettyJson(detail.responseBody)}</CodeSnippet>
      </Section>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: "1rem" }}>
      <h4
        style={{
          fontSize: "0.75rem",
          textTransform: "uppercase",
          color: "var(--cds-text-secondary)",
          marginBottom: "0.5rem",
        }}
      >
        {title}
      </h4>
      {children}
    </div>
  );
}

function prettyJson(str: string): string {
  try {
    return JSON.stringify(JSON.parse(str), null, 2);
  } catch {
    return str;
  }
}

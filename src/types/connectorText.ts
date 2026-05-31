// Minimal reconstruction of the `connector_text` content-block type.
//
// The original file was omitted from the leak. It is imported statically by
// messages.ts, claude.ts, logging.ts and Message.tsx, but every code path that
// actually consumes a connector-text block is gated behind
// `feature('CONNECTOR_TEXT')`, which is `false` in the dev shim. So this stub
// only needs to be type-correct for imports to resolve; the logic never runs.

/** Discriminant for connector-text content blocks. */
export const CONNECTOR_TEXT_BLOCK_TYPE = 'connector_text' as const

/**
 * A server-side-rendered "connector text" content block. Anthropic emits these
 * for certain connector/MCP responses. Field name matches usage in claude.ts
 * (`contentBlock.connector_text`) and Message.tsx (`param.connector_text`).
 */
export interface ConnectorTextBlock {
  type: typeof CONNECTOR_TEXT_BLOCK_TYPE
  connector_text: string
  [key: string]: unknown
}

/** Streaming delta for a connector-text block. */
export interface ConnectorTextDelta {
  type: 'connector_text_delta'
  connector_text: string
  [key: string]: unknown
}

/** Alias kept for the import in claude.ts. */
export type ConnectorText = ConnectorTextBlock

/** Type guard: is this content block a connector-text block? */
export function isConnectorTextBlock(block: unknown): block is ConnectorTextBlock {
  return (
    typeof block === 'object' &&
    block !== null &&
    (block as { type?: unknown }).type === CONNECTOR_TEXT_BLOCK_TYPE
  )
}

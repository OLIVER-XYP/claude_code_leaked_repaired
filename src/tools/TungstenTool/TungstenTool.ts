import { z } from 'zod/v4'
import { buildTool, type ToolDef } from '../../Tool.js'
import { lazySchema } from '../../utils/lazySchema.js'

// Reconstruction stub: the original TungstenTool source was omitted from the
// leak, but `tools.ts` imports and registers it. It is shipped here as a
// permanently-disabled no-op so the registry resolves and the CLI boots.
// `isEnabled() === false` keeps it out of the active tool set, so it is never
// advertised to the model and never invoked.

const inputSchema = lazySchema(() => z.strictObject({}))
type InputSchema = ReturnType<typeof inputSchema>

const outputSchema = lazySchema(() => z.object({}))
type OutputSchema = ReturnType<typeof outputSchema>

export type Output = z.infer<OutputSchema>

export const TungstenTool = buildTool({
  name: 'Tungsten',
  searchHint: 'unavailable',
  async description() {
    return 'Unavailable in this build.'
  },
  async prompt() {
    return 'Unavailable in this build.'
  },
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  get outputSchema(): OutputSchema {
    return outputSchema()
  },
  userFacingName() {
    return 'Tungsten'
  },
  isEnabled() {
    return false
  },
  isConcurrencySafe() {
    return true
  },
  isReadOnly() {
    return true
  },
  renderToolUseMessage() {
    return null
  },
  async call() {
    return { data: {} }
  },
  mapToolResultToToolResultBlockParam(_content, toolUseID) {
    return {
      tool_use_id: toolUseID,
      type: 'tool_result',
      content: 'Tungsten tool is not available in this build.',
    }
  },
} satisfies ToolDef<InputSchema, Output>)

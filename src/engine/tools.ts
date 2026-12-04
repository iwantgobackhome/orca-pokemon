import type { GameState, ToolBaseline, ToolGroup } from './types.ts'

export const TOOL_TYPES = {
  shell: ['fire', 'electric', 'fighting'],
  write: ['steel', 'ground', 'rock'],
  read: ['grass', 'psychic', 'bug'],
  web: ['water', 'flying', 'ice'],
  agent: ['ghost', 'dark', 'dragon'],
  other: ['normal', 'poison', 'fairy'],
} satisfies Record<ToolGroup, string[]>
export const toolGroups = Object.keys(TOOL_TYPES) as ToolGroup[]
const EMA_ALPHA = 2 / (500 + 1)

export function toolGroup(name: string): ToolGroup {
  const normalized = name.toLowerCase()
  const segments = normalized.split(/__|[./:]/)
  const tool = segments.at(-1) ?? ''
  if (segments.includes('web') || /^(websearch|webfetch|web_search|web_fetch|web_run|fetch|browse)$/.test(tool)) return 'web'
  if (/^(bash|shell|powershell|exec|exec_command|run_command|terminal)$/.test(tool)) return 'shell'
  if (/^(edit|write|write_file|edit_file|replace|apply_patch|notebookedit|multiedit)$/.test(tool)) return 'write'
  if (/^(read|read_file|grep|glob|find|list_files|list_directory|search_files)$/.test(tool)) return 'read'
  if (/^(task|agent|spawn_agent|wait_agent|send_message|followup_task)$/.test(tool)) return 'agent'
  return 'other'
}

export function toolBaseline(state: Pick<GameState, 'toolBaseline' | 'weekly' | 'weeklyHistory'>): ToolBaseline {
  if (state.toolBaseline) return state.toolBaseline
  // Legacy saves retain group counts in the current week and up to eight archived weeks.
  const counts = { shell: 0, write: 0, read: 0, web: 0, agent: 0, other: 0 }
  let total = 0
  for (const week of [...(state.weeklyHistory ?? []), state.weekly]) {
    if (!week) continue
    for (const group of toolGroups) {
      const count = week.tools[group] ?? 0
      counts[group] += count
      total += count
    }
  }
  for (const group of toolGroups) counts[group] = total ? counts[group] / total : 1 / toolGroups.length
  return counts
}

export function recordTool(state: GameState, group: ToolGroup) {
  const baseline = toolBaseline(state)
  for (const key of toolGroups) baseline[key] += EMA_ALPHA * (Number(key === group) - baseline[key])
  state.toolBaseline = baseline
  state.recentTools = [...state.recentTools.slice(-19), group]
}

export function typeWeights(state: Pick<GameState, 'recentTools' | 'toolBaseline' | 'weekly' | 'weeklyHistory'>) {
  const baseline = toolBaseline(state)
  // Preserve first occurrence as the battle tiebreaker.
  const counts = new Map<ToolGroup, number>()
  for (const group of state.recentTools) counts.set(group, (counts.get(group) ?? 0) + 1)
  const weights = new Map<string, number>()
  for (const [group, count] of counts) {
    const excess = count / state.recentTools.length - baseline[group]
    // Even an uninterrupted run of one tool can leave a rounding residual in the EMA.
    if (excess <= 1e-12) continue
    for (const type of TOOL_TYPES[group]) weights.set(type, 1 + 2 * excess)
  }
  return weights
}

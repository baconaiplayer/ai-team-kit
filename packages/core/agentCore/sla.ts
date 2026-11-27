/**
 * 任務期限：預設 24 小時、緊急類 2 小時、規劃類放寬。專案可以在 defineProject({ sla }) 加自己的類型。
 * 到期沒做完由營運長接手（收件匣 sweep，K2-1）。
 */
export type TaskPriority = 'normal' | 'urgent'

export const DEFAULT_HOURS = 24
export const URGENT_HOURS = 2

/** 核心的緊急類：系統或客人正在受影響、晚一點損失就擴大的 */
export const CORE_URGENT_TYPES: readonly string[] = ['security_alert', 'payment_incident', 'emergency', 'incident', 'deploy_regression']

/** 核心的長期限類（小時） */
export const CORE_LONG_TYPES: Readonly<Record<string, number>> = {
  build_tool: 48,
  ops_week_plan: 72,
  dev_roadmap_plan: 72,
}

export interface SlaConfig {
  urgentTypes?: string[]
  hoursByType?: Record<string, number>
}

export function taskSla(type: string, priority?: TaskPriority, cfg: SlaConfig = {}): { hours: number; priority: TaskPriority } {
  const urgent = new Set([...CORE_URGENT_TYPES, ...(cfg.urgentTypes ?? [])])
  if (priority === 'urgent' || urgent.has(type)) return { hours: URGENT_HOURS, priority: 'urgent' }
  const hours = cfg.hoursByType?.[type] ?? CORE_LONG_TYPES[type] ?? DEFAULT_HOURS
  return { hours, priority: 'normal' }
}

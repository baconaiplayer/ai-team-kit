/**
 * 每位員工都有的共同規矩：職位說明書的 duties 一律在最後接 `...COMMON_DUTIES`。
 * 文字來自模組核心（CORE_RULES），改模組那份就好。
 */
import { CORE_RULES } from '@baconaiplayer/ai-team-kit'

export const COMMON_DUTIES: string[] = [...CORE_RULES]

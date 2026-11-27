/**
 * AI 規劃器看得到的工具說明。核心只帶收件匣的工具，專案自己 registerToolSpec() 加。
 *
 * 規劃器只看得到「有說明＋職位說明書有列（不是 L0）＋已經 registerAction」的動作；其他動作（排程自己跑的那些）不給模型挑。
 * 真正能不能做照舊由 act() 決定（開關、紅線、上限、預算、等級）。
 * output：這個動作會把文字送到外面（公告、貼文、信）→ 送出前先過 checkOutput（K2-5），值是檢查器看的種類。
 */
import type { Registry } from '../agentCore/registry'
import type { ActionLevel, AgentRole } from '../agentCore/types'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export interface ToolSpec {
  desc: string
  /** 範例 JSON（規劃器照這個形狀填） */
  input: string
  /** 會對外產出文字的種類（notice、post、email…）；有值的動作送出前先檢查 */
  output?: string
  /** 只給這幾位員工看（預設全部） */
  agents?: string[]
}

export const CORE_TOOL_SPECS: Record<string, ToolSpec> = {
  escalate_to_owner: {
    desc: '送決定人待確認（L1）。只限要老闆授權的事（花錢、刪資料、換密碼／改權限／帳號、動客人的錢或權益、對外公開，加上專案明列的種類）、紅線或 L0；改派、授權別人做事、缺資料、其他一律不准用（系統會擋，改自己做、派人或補工具）。proposal 要完整；有具體動作就放 followup，同意後照那份參數做',
    input: '{"proposal":"一段話","reason":"授權種類或 red_line|L0","followup":{"action":"動作名","input":{}}}',
  },
  request_tool: {
    desc: '缺工具：沒有任何列出的動作做得到這件事時用。交給技術長補（資料查詢類補一支唯讀 view，要寫程式的排本機開發），補好後這張任務會自動回到你手上再做一次',
    input: '{"tool":"想要的動作名（英文小寫底線）","need":"要它做什麼、輸入什麼、輸出什麼","kind":"view|code"}',
  },
  delegate_task: {
    desc: '拆小、交給別的員工做（對方用他自己的權限）。子任務做完會帶著結果回到你手上',
    input: '{"to":"員工 id","title":"一句話","detail":"要做什麼、為什麼"}',
  },
  query_view: {
    desc: '讀技術長補好的唯讀 view（任務內容的 tool_ready 會告訴你是哪一支），拿資料把任務做完',
    input: '{"view":"vw_xxx","limit":50}',
  },
  chat_task: {
    desc: '在這張任務底下留一句話（問同事、記進度）',
    input: '{"text":"一句話"}',
  },
  reassign_task: {
    desc: '（營運長）把這張任務改派給另一個員工（對方的工具做得到的）',
    input: '{"to":"員工 id","note":"為什麼給他、要他怎麼做"}',
  },
}

/** 英文版的核心工具說明（project.locale === 'en' 時給規劃器看；input 的欄位名一樣） */
export const CORE_TOOL_SPECS_EN: Record<string, ToolSpec> = {
  escalate_to_owner: {
    desc: "Send to the decider for approval (L1). Only for things that need the owner's authority (spending money, deleting data, changing passwords/permissions/accounts, touching customers' money or rights, publishing externally, plus any kinds the project lists), red lines, or L0. Never use it for reassigning, authorizing someone else, missing data or anything else (the system blocks it; do it yourself, delegate, or request a tool). Write a complete proposal; if there is a concrete action, put it in followup and it runs with exactly those parameters once approved",
    input: '{"proposal":"one paragraph","reason":"owner-authority kind or red_line|L0","followup":{"action":"action name","input":{}}}',
  },
  request_tool: {
    desc: 'Missing tool: use when none of the listed actions can do this. Goes to the CTO (a read-only view for data lookups, the local dev worker for anything that needs code); once built, this task comes back to you automatically to try again',
    input: '{"tool":"wanted action name (lowercase, underscores)","need":"what it should do, its input and output","kind":"view|code"}',
  },
  delegate_task: {
    desc: 'Split the work and hand it to another agent (they use their own permissions). When the subtask is done its result comes back to you',
    input: '{"to":"agent id","title":"one sentence","detail":"what to do and why"}',
  },
  query_view: {
    desc: 'Read a read-only view the CTO built (tool_ready in the task content tells you which one) and use the data to finish the task',
    input: '{"view":"vw_xxx","limit":50}',
  },
  chat_task: {
    desc: 'Leave a note on this task (ask a colleague, log progress)',
    input: '{"text":"one sentence"}',
  },
  reassign_task: {
    desc: '(COO) Reassign this task to another agent whose tools can do it',
    input: '{"to":"agent id","note":"why them and how they should do it"}',
  },
}

export class ToolSpecs {
  private specs: Map<string, ToolSpec>
  private readonly locale: Locale

  constructor(locale: Locale = 'zh-TW') {
    this.locale = locale
    this.specs = new Map<string, ToolSpec>(Object.entries(locale === 'en' ? CORE_TOOL_SPECS_EN : CORE_TOOL_SPECS))
  }

  register(name: string, spec: ToolSpec) {
    const msg = tr(M, this.locale)
    if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(msg('toolNameErr', { name }))
    if (!spec.desc?.trim() || !spec.input?.trim()) throw new Error(msg('toolSpecErr', { name }))
    this.specs.set(name, spec)
  }
  get(name: string): ToolSpec | undefined {
    return this.specs.get(name)
  }
  outputKind(name: string): string | undefined {
    return this.specs.get(name)?.output
  }

  /** 這位員工的規劃器看得到的工具 */
  forRole(role: Pick<AgentRole, 'id' | 'tools'>, registry: Pick<Registry, 'getAction'>): { name: string; level: ActionLevel; spec: ToolSpec }[] {
    return Object.entries(role.tools)
      .filter(([name, level]) => {
        if (level === 'L0') return false
        const spec = this.specs.get(name)
        if (!spec) return false
        if (spec.agents && !spec.agents.includes(role.id)) return false
        return !!registry.getAction(name)
      })
      .map(([name, level]) => ({ name, level, spec: this.specs.get(name)! }))
  }
}

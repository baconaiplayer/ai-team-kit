/**
 * {{NAME}} 的 AI 模型：**自己找、自己接**，不用先決定用哪一家。
 *
 * 啟動時看這台電腦有什麼能用（npx ai-team-kit ai detect 可以先看結果）：
 *   - 已登入的 CLI（訂閱）：claude、codex、gemini
 *   - 本機模型伺服器：Ollama、LM Studio、vLLM／llama.cpp（其他網址填 KIT_LOCAL_AI_URLS）
 *   - 設定檔裡的 API 金鑰：Anthropic、OpenAI、Google、OpenRouter、DeepSeek、Groq、Mistral、xAI、Together、Fireworks
 * 每件事分簡單／一般／困難，同一級先用不另外花錢的（訂閱 → 本機 → API），掛了自動換下一個、失敗才升級。
 *
 * 想固定用哪個模型：設定檔填 KIT_MODEL_<來源>_<LIGHT|STANDARD|HEAVY>=模型名（例 KIT_MODEL_OLLAMA_HEAVY=qwen3:32b），
 * 或在下面 overrides 寫死（排在自動找到的前面）。
 */
import { autoModelRouter, findBin } from '@baconaiplayer/ai-team-kit'

const { runner, found } = await autoModelRouter({
  findBin: (name) => findBin(name, process.env, process.env[`${name.toUpperCase()}_BIN`]),
  overrides: {
    // heavy: [{ provider: 'anthropic', model: '<模型名>' }],
  },
  maxTokens: { light: 800, standard: 2500, heavy: 8000 },
})

/** 找不到任何 AI 時是 null：規則型的工作照做，要 AI 動腦的會說「這個專案沒有接 AI」 */
export { runner, found }

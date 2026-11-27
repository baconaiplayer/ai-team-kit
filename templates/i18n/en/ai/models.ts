/**
 * {{NAME}}'s AI models: **found and connected automatically**; no need to choose a provider up front.
 *
 * At startup it looks for what this machine can use (run npx ai-team-kit ai detect to see the result first):
 *   - Logged-in CLIs (subscription): claude, codex, gemini
 *   - Local model servers: Ollama, LM Studio, vLLM / llama.cpp (other URLs go in KIT_LOCAL_AI_URLS)
 *   - API keys in the settings file: Anthropic, OpenAI, Google, OpenRouter, DeepSeek, Groq, Mistral, xAI, Together, Fireworks
 * Every job is light / standard / heavy; within a level, options that cost nothing extra come first (subscription → local → API).
 * If one fails it moves to the next automatically, and only steps up a level after failing.
 *
 * To pin a model: set KIT_MODEL_<SOURCE>_<LIGHT|STANDARD|HEAVY>=model-name in the settings file (e.g. KIT_MODEL_OLLAMA_HEAVY=qwen3:32b),
 * or hard-code it in overrides below (placed ahead of what was found automatically).
 */
import { autoModelRouter, findBin } from '@baconaiplayer/ai-team-kit'

const { runner, found } = await autoModelRouter({
  findBin: (name) => findBin(name, process.env, process.env[`${name.toUpperCase()}_BIN`]),
  overrides: {
    // heavy: [{ provider: 'anthropic', model: '<model name>' }],
  },
  maxTokens: { light: 800, standard: 2500, heavy: 8000 },
})

/** null when no AI is found: rule-based work still runs; work that needs an AI says "this project has no AI connected" */
export { runner, found }

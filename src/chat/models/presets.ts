// Starting points for Settings › Models › Add connection. A preset only fills
// in the form; every field stays editable, and "Custom" starts blank. Ported
// from Forge.
import type { ApiStyle, SignIn } from "../types";

export interface Preset {
  id: string;
  name: string;
  style: ApiStyle;
  baseUrl: string;
  signIn: SignIn;
  /** One line under the form. */
  hint: string;
}

export const PRESETS: Preset[] = [
  {
    id: "gateway",
    name: "AI gateway",
    style: "anthropic",
    baseUrl: "https://",
    signIn: "none",
    hint: "Your company's Anthropic-compatible gateway, usually its address followed by /anthropic. It identifies you by network or VPN.",
  },
  {
    id: "anthropic",
    name: "Anthropic API",
    style: "anthropic",
    baseUrl: "https://api.anthropic.com",
    signIn: "apiKey",
    hint: "Pay-as-you-go Claude with an API key from console.anthropic.com.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    style: "anthropic",
    baseUrl: "https://openrouter.ai/api",
    signIn: "bearer",
    hint: "Hundreds of models (Gemini, Grok, Llama, …) with one key. Runs in Claude chats.",
  },
  {
    id: "ollama",
    name: "Ollama",
    style: "anthropic",
    baseUrl: "http://localhost:11434",
    signIn: "none",
    hint: "Local models. Small models rarely manage agent work; prefer a large coding model.",
  },
  {
    id: "openai",
    name: "OpenAI API",
    style: "openai",
    baseUrl: "https://api.openai.com/v1",
    signIn: "bearer",
    hint: "OpenAI models with an API key instead of your ChatGPT sign-in.",
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    style: "openai",
    baseUrl: "https://api.x.ai/v1",
    signIn: "bearer",
    hint: "Grok models with an xAI API key.",
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    style: "openai",
    baseUrl: "https://router.huggingface.co/v1",
    signIn: "bearer",
    hint: "Open-weight models through Hugging Face's router, with a Hugging Face token.",
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    style: "openai",
    baseUrl: "http://localhost:1234/v1",
    signIn: "none",
    hint: "Local models served by LM Studio.",
  },
  {
    id: "custom",
    name: "",
    style: "openai",
    baseUrl: "https://",
    signIn: "bearer",
    hint: "Any endpoint that speaks the Anthropic Messages API or OpenAI's Responses API.",
  },
];

export const presetById = (id: string | null | undefined) => PRESETS.find((p) => p.id === id);

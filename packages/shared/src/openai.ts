/**
 * Subset of the OpenAI Chat Completions schema we accept and emit.
 *
 * We accept any extra fields (forward-compat with OpenAI SDKs) but only
 * validate the ones we route on. Extras are passed through to the worker.
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
  tool_call_id?: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  n?: number;
  stop?: string | string[];
  user?: string;
  // vngpu extensions (also settable via headers):
  vngpu_region?: 'hn-vnpt' | 'hcm-viettel';
  vngpu_priority?: 'realtime' | 'batch';
}

export interface ChatCompletionChoice {
  index: number;
  message: { role: 'assistant'; content: string };
  finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
}

export interface ChatCompletionUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage: ChatCompletionUsage;
  // vngpu extensions
  vngpu: {
    region: string;
    worker_id: string;
    ttft_ms: number;
    total_ms: number;
    cost_vnd: number;
  };
}

export interface ChatCompletionStreamChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: { role?: 'assistant'; content?: string };
    finish_reason: ChatCompletionChoice['finish_reason'];
  }>;
}

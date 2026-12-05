import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Minimal Gemini REST client for multi-turn function calling.
 *
 * Model turns must be sent back exactly as received (including `thoughtSignature`
 * parts) while a tool-calling turn is in progress, so `content` is returned raw.
 */

export interface GeminiFunctionCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface GeminiGenerateRequest {
  systemInstruction?: string;
  contents: GeminiContent[];
  tools?: GeminiFunctionDeclaration[];
  /** AUTO lets the model choose; NONE forces a plain-text answer. */
  toolMode?: 'AUTO' | 'NONE';
  temperature?: number;
}

export interface GeminiUsage {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface GeminiGenerateResult {
  content: GeminiContent;
  finishReason?: string;
  usage: GeminiUsage;
}

export class GeminiRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GeminiRequestError';
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
const RETRYABLE_STATUSES = new Set([429, 500, 503]);

@Injectable()
export class GeminiClient {
  private readonly logger = new Logger(GeminiClient.name);
  private readonly apiKey: string;
  readonly modelName: string;

  constructor(configService: ConfigService) {
    this.apiKey = (configService.get<string>('GEMINI_API_KEY', '') || '').trim();
    this.modelName = (
      configService.get<string>('GEMINI_MODEL', 'gemini-2.5-flash') ||
      'gemini-2.5-flash'
    ).trim();
  }

  get isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async generateContent(
    request: GeminiGenerateRequest,
  ): Promise<GeminiGenerateResult> {
    if (!this.isConfigured) {
      throw new GeminiRequestError('GEMINI_API_KEY is not configured');
    }

    const body: Record<string, unknown> = {
      contents: request.contents,
      generationConfig: { temperature: request.temperature ?? 0.4 },
    };
    if (request.systemInstruction) {
      body.systemInstruction = { parts: [{ text: request.systemInstruction }] };
    }
    if (request.tools && request.tools.length > 0) {
      body.tools = [{ functionDeclarations: request.tools }];
      body.toolConfig = {
        functionCallingConfig: { mode: request.toolMode || 'AUTO' },
      };
    }

    try {
      return await this.post(body);
    } catch (err) {
      if (
        err instanceof GeminiRequestError &&
        err.status !== undefined &&
        RETRYABLE_STATUSES.has(err.status)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        return this.post(body);
      }
      throw err;
    }
  }

  private async post(body: Record<string, unknown>): Promise<GeminiGenerateResult> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.modelName)}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Header instead of ?key= so the key never lands in URL logs.
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err: any) {
      const reason = err?.name === 'AbortError' ? 'timed out' : 'network error';
      throw new GeminiRequestError(`Gemini request ${reason}`);
    } finally {
      clearTimeout(timer);
    }

    const payload: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = String(payload?.error?.message || res.statusText || 'error').slice(0, 300);
      this.logger.warn(`Gemini HTTP ${res.status}: ${message}`);
      throw new GeminiRequestError(`Gemini HTTP ${res.status}: ${message}`, res.status);
    }

    const candidate = payload?.candidates?.[0];
    if (!candidate?.content?.parts) {
      const blockReason = payload?.promptFeedback?.blockReason;
      throw new GeminiRequestError(
        blockReason
          ? `Gemini blocked the prompt (${blockReason})`
          : `Gemini returned no content (finishReason: ${candidate?.finishReason || 'unknown'})`,
      );
    }

    const usage = payload?.usageMetadata || {};
    return {
      content: {
        role: 'model',
        parts: candidate.content.parts as GeminiPart[],
      },
      finishReason: candidate.finishReason,
      usage: {
        promptTokens: usage.promptTokenCount || 0,
        outputTokens: usage.candidatesTokenCount || 0,
        totalTokens: usage.totalTokenCount || 0,
      },
    };
  }
}

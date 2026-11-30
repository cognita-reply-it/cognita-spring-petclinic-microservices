import { Body, Controller, Header, Headers, HttpCode, Injectable, Module, Post, Res } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Message, ModelProvider } from './provider';
import { ClinicTools, clinicalTools } from './tools';

const unavailable = 'Chat is currently unavailable. Please try again later.';
const systemMessage: Message = {
  role: 'system',
  content: 'You are a friendly, professional assistant for Spring Petclinic. Answer questions and perform actions '
    + "on the user's behalf about veterinarians, owners, pets and visits. Use clinical tools for accurate records. "
    + 'If you do not know the answer, say so and ask a clarifying question. When you know the answer, '
    + 'answer without follow-up questions. If the user is unsure about vet results, explain there may be '
    + 'additional records. When asked how many vets there are in total, say there are many and ask for criteria.',
};
const sessionTtl = 30 * 60 * 1000;

interface Conversation {
  history: Message[];
  lastActive: number;
  queue: Promise<void>;
  pending: number;
}

@Injectable()
class ChatService {
  private readonly sessions = new Map<string, Conversation>();

  constructor(private readonly provider: ModelProvider, private readonly clinic: ClinicTools) {}

  session(cookie: string): { id: string; conversation: Conversation } {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (session.pending === 0 && now - session.lastActive >= sessionTtl) this.sessions.delete(id);
    }
    const prefix = 'petclinic_chat=';
    const supplied = cookie.split(';').map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
    const existing = supplied && this.sessions.get(supplied);
    if (supplied && existing) {
      existing.lastActive = now;
      // Insertion order is used for eviction when the session cache reaches capacity.
      this.sessions.delete(supplied);
      this.sessions.set(supplied, existing);
      return { id: supplied, conversation: existing };
    }
    if (this.sessions.size >= 1000) {
      const oldest = [...this.sessions].find(([, session]) => session.pending === 0);
      if (!oldest) throw new Error('All chat sessions are busy');
      this.sessions.delete(oldest[0]);
    }
    const id = randomBytes(32).toString('hex');
    const conversation = { history: [], lastActive: now, queue: Promise.resolve(), pending: 0 };
    this.sessions.set(id, conversation);
    return { id, conversation };
  }

  exchange(session: Conversation, query: string): Promise<string> {
    session.pending++;
    const turn = session.queue.then(async () => {
      const user: Message = { role: 'user', content: query };
      const messages: Message[] = [systemMessage, ...session.history, user];
      for (let round = 0; round <= 8; round++) {
        const message = await this.provider.chat(messages, clinicalTools);
        if (!message.tool_calls?.length) {
          if (typeof message.content !== 'string' || !message.content.trim()) throw new Error('Empty chat response');
          session.history.push(user, { role: 'assistant', content: message.content });
          session.history = session.history.slice(-10);
          return message.content;
        }
        if (!Array.isArray(message.tool_calls) || round === 8) throw new Error('Invalid tool loop');
        messages.push(message);
        for (const call of message.tool_calls) {
          if (!call.id || call.type !== 'function') throw new Error('Invalid tool call');
          const result = await this.clinic.execute(call);
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }
      throw new Error('Chat exceeded tool loop limit');
    }).finally(() => {
      session.lastActive = Date.now();
      session.pending--;
    });
    session.queue = turn.then(() => {}, () => {});
    return turn;
  }
}

@Controller()
class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Post('chatclient')
  @HttpCode(200)
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async exchange(@Body() query: unknown, @Headers('cookie') cookie: string | undefined,
    @Res({ passthrough: true }) response: { header(key: string, value: string): unknown }): Promise<string> {
    if (typeof query !== 'string' || !query.trim()) return unavailable;
    try {
      const { id, conversation } = this.chat.session(cookie || '');
      response.header('Set-Cookie', 'petclinic_chat=' + id + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800');
      return await this.chat.exchange(conversation, query);
    } catch {
      return unavailable;
    }
  }
}

@Module({ controllers: [ChatController], providers: [ModelProvider, ClinicTools, ChatService] })
export class GenaiModule {}

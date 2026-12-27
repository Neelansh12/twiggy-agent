import type { NextFunction, Request, Response } from 'express';
import { agentChatSchema } from './agent.schemas.js';
import type { AgentService } from './agent.service.js';

export class AgentController {
  constructor(private readonly service: AgentService) {}

  chat = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const parsed = agentChatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid chat request',
          details: parsed.error.flatten(),
        },
      });
      return;
    }
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }
    const bearerToken = req.headers.authorization?.slice('Bearer '.length).trim();
    if (!bearerToken) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }
    try {
      const result = await this.service.chat(
        req.user.id,
        bearerToken,
        parsed.data.conversationId,
        parsed.data.message,
      );
      if (req.headers.accept?.includes('text/event-stream')) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        const send = (event: string, data: unknown) => {
          res.write(`event: ${event}\n`);
          res.write(`data: ${JSON.stringify(data)}\n\n`);
        };

        for (const event of result.events) {
          if (event.type === 'tool_start') {
            send('tool.started', event);
          } else if (event.type === 'tool_completion') {
            send('tool.completed', event);
          } else if (event.type === 'cart_change') {
            send('cart.updated', event);
          } else if (event.type === 'confirmation_required') {
            send('confirmation.required', event);
          } else if (event.type === 'order_result') {
            send('order.completed', event);
          } else if (event.type === 'error') {
            send('error', event);
          }
        }
        for (const text of result.assistantMessages) {
          send('message.delta', { delta: text, conversationId: result.conversationId });
        }
        send('message.completed', result);
        res.end();
        return;
      }
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  history = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }
    try {
      const history = await this.service.history(req.user.id, String(req.params.conversationId));
      if (!history) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
        return;
      }
      res.status(200).json(history);
    } catch (error) {
      next(error);
    }
  };

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
      return;
    }
    try {
      const conversations = await this.service.list(req.user.id);
      res.status(200).json({ conversations });
    } catch (error) {
      next(error);
    }
  };
}

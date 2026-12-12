import { Injectable } from '@nestjs/common';
import type { AiTaskKind } from '../../generated/prisma/enums.js';
import type { AiTaskHandler } from './ai-task.types.js';

/** Feature modules register their handler here when they start. Nothing is registered by this module itself. */
@Injectable()
export class AiTaskHandlerRegistry {
  private readonly handlers = new Map<AiTaskKind, AiTaskHandler>();

  register(handler: AiTaskHandler): void {
    if (this.handlers.has(handler.kind)) {
      throw new Error(`An AI task handler for ${handler.kind} is already registered.`);
    }
    this.handlers.set(handler.kind, handler);
  }

  kinds(): AiTaskKind[] {
    return [...this.handlers.keys()];
  }

  get(kind: AiTaskKind): AiTaskHandler | undefined {
    return this.handlers.get(kind);
  }
}

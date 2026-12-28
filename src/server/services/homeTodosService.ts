import { and, count, desc, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { homeTodos } from '../db/schema';
import {
  HOME_TODO_TITLE_MAX_LENGTH,
  HOME_TODOS_LIMIT_MESSAGE,
  HOME_TODOS_MAX_INCOMPLETE,
  HomeTodosError,
  type CreateHomeTodoInput,
  type HomeTodo,
  type PatchHomeTodoInput,
} from '../../shared/types/homeTodos';

type HomeTodoRow = typeof homeTodos.$inferSelect;

function toDto(row: HomeTodoRow): HomeTodo {
  return {
    id: row.id,
    project: row.project,
    title: row.title,
    completed: row.completed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function requireOwner(userId: string, project: string): { userId: string; project: string } {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new HomeTodosError('User is required', 'VALIDATION');
  }
  const projectName = typeof project === 'string' ? project.trim() : '';
  if (!projectName) throw new HomeTodosError('Project is required', 'VALIDATION');
  return { userId, project: projectName };
}

function ownedBy(owner: { userId: string; project: string }) {
  return and(eq(homeTodos.userId, owner.userId), eq(homeTodos.project, owner.project));
}

export function normalizeHomeTodoTitle(raw: unknown): string {
  const title = typeof raw === 'string' ? raw.trim() : '';
  if (!title) throw new HomeTodosError('Title is required', 'VALIDATION');
  if (title.length > HOME_TODO_TITLE_MAX_LENGTH) {
    throw new HomeTodosError(
      `Title must be at most ${HOME_TODO_TITLE_MAX_LENGTH} characters`,
      'VALIDATION',
    );
  }
  return title;
}

async function countIncomplete(owner: { userId: string; project: string }): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(homeTodos)
    .where(and(ownedBy(owner), eq(homeTodos.completed, false)));
  return Number(row?.value ?? 0);
}

export async function listHomeTodos(userId: string, project: string): Promise<HomeTodo[]> {
  const owner = requireOwner(userId, project);
  const rows = await db
    .select()
    .from(homeTodos)
    .where(ownedBy(owner))
    .orderBy(desc(homeTodos.createdAt));
  return rows.map(toDto);
}

export async function createHomeTodo(
  userId: string,
  project: string,
  input: CreateHomeTodoInput,
): Promise<HomeTodo> {
  const owner = requireOwner(userId, project);
  const title = normalizeHomeTodoTitle(input?.title);
  const incomplete = await countIncomplete(owner);
  if (incomplete >= HOME_TODOS_MAX_INCOMPLETE) {
    throw new HomeTodosError(HOME_TODOS_LIMIT_MESSAGE, 'LIMIT_REACHED');
  }
  const now = new Date().toISOString();
  const [row] = await db
    .insert(homeTodos)
    .values({ ...owner, title, completed: false, createdAt: now, updatedAt: now })
    .returning();
  if (!row) throw new HomeTodosError('Could not create to-do', 'VALIDATION');
  return toDto(row);
}

export async function patchHomeTodo(
  userId: string,
  project: string,
  id: string,
  input: PatchHomeTodoInput,
): Promise<HomeTodo> {
  const owner = requireOwner(userId, project);
  if (typeof input?.completed !== 'boolean') {
    throw new HomeTodosError('completed must be a boolean', 'VALIDATION');
  }
  const [row] = await db
    .update(homeTodos)
    .set({ completed: input.completed, updatedAt: new Date().toISOString() })
    .where(and(eq(homeTodos.id, id), ownedBy(owner)))
    .returning();
  if (!row) throw new HomeTodosError('To-do not found', 'NOT_FOUND');
  return toDto(row);
}

export async function deleteHomeTodo(userId: string, project: string, id: string): Promise<void> {
  const owner = requireOwner(userId, project);
  const [row] = await db
    .delete(homeTodos)
    .where(and(eq(homeTodos.id, id), ownedBy(owner)))
    .returning();
  if (!row) throw new HomeTodosError('To-do not found', 'NOT_FOUND');
}

export async function clearCompletedHomeTodos(
  userId: string,
  project: string,
): Promise<number> {
  const owner = requireOwner(userId, project);
  const rows = await db
    .delete(homeTodos)
    .where(and(ownedBy(owner), eq(homeTodos.completed, true)))
    .returning();
  return rows.length;
}
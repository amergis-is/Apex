export const HOME_TODO_TITLE_MAX_LENGTH = 200;
export const HOME_TODOS_MAX_INCOMPLETE = 50;

export const HOME_TODOS_LIMIT_MESSAGE =
  `You can keep up to ${HOME_TODOS_MAX_INCOMPLETE} incomplete to-dos per project`;

export interface HomeTodo {
  id: string;
  project: string;
  title: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HomeTodosListResponse {
  items: HomeTodo[];
}

export interface CreateHomeTodoInput {
  title: string;
}

export interface PatchHomeTodoInput {
  completed: boolean;
}

export interface ClearHomeTodosCompletedResponse {
  deleted: number;
}

export type HomeTodosErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'LIMIT_REACHED';

export class HomeTodosError extends Error {
  readonly code: HomeTodosErrorCode;

  constructor(message: string, code: HomeTodosErrorCode = 'VALIDATION') {
    super(message);
    this.name = 'HomeTodosError';
    this.code = code;
  }
}
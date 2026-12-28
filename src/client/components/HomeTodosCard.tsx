import React, { useState } from 'react';
import {
  useClearCompletedHomeTodos,
  useCreateHomeTodo,
  useDeleteHomeTodo,
  useHomeTodos,
  usePatchHomeTodo,
} from '../hooks/useHomeTodos';
import { HOME_TODO_TITLE_MAX_LENGTH } from '../../shared/types/homeTodos';
import styles from './HomeTodosCard.module.css';

interface HomeTodosCardProps {
  project: string;
}

export const HomeTodosCard: React.FC<HomeTodosCardProps> = ({ project }) => {
  const [draft, setDraft] = useState('');
  const { data: items = [], isLoading, isError, error } = useHomeTodos(project);
  const createTodo = useCreateHomeTodo(project);
  const patchTodo = usePatchHomeTodo(project);
  const deleteTodo = useDeleteHomeTodo(project);
  const clearCompleted = useClearCompletedHomeTodos(project);

  const hasCompleted = items.some((item) => item.completed);
  const trimmed = draft.trim();
  const canAdd = trimmed.length > 0 && trimmed.length <= HOME_TODO_TITLE_MAX_LENGTH;

  const handleAdd = () => {
    if (!canAdd || createTodo.isPending) return;
    createTodo.mutate(
      { title: trimmed },
      {
        onSuccess: () => setDraft(''),
      },
    );
  };

  return (
    <section
      className={styles.card}
      aria-labelledby="home-todos-heading"
      {...{ 'data-testid': 'home-todos-card' }}
    >
      <h3 id="home-todos-heading" className={styles.heading}>
        My to-dos
      </h3>

      <div className={styles.addRow}>
        <input
          type="text"
          className={styles.input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          maxLength={HOME_TODO_TITLE_MAX_LENGTH}
          placeholder="Add a task…"
          aria-label="New to-do title"
          disabled={createTodo.isPending}
          {...{ 'data-testid': 'home-todos-input' }}
        />
        <button
          type="button"
          className={styles.addButton}
          onClick={handleAdd}
          disabled={!canAdd || createTodo.isPending}
          {...{ 'data-testid': 'home-todos-add' }}
        >
          Add
        </button>
      </div>

      {isLoading ? <p className={styles.status}>Loading to-dos…</p> : null}
      {isError ? (
        <p className={styles.error} role="alert">
          {(error as Error)?.message ?? 'Could not load to-dos'}
        </p>
      ) : null}
      {createTodo.isError ? (
        <p className={styles.error} role="alert">
          {createTodo.error.message}
        </p>
      ) : null}

      {!isLoading && !isError && items.length === 0 ? (
        <p className={styles.empty}>No to-dos yet. Add one above.</p>
      ) : null}

      {items.length > 0 ? (
        <ul className={styles.list}>
          {items.map((item) => (
            <li
              key={item.id}
              className={styles.row}
              {...{ 'data-testid': 'home-todos-row', 'data-todo-id': item.id }}
            >
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={item.completed}
                disabled={patchTodo.isPending}
                onChange={() =>
                  patchTodo.mutate({ id: item.id, input: { completed: !item.completed } })
                }
                aria-label={item.completed ? `Mark "${item.title}" incomplete` : `Mark "${item.title}" complete`}
                {...{ 'data-testid': 'home-todos-complete' }}
              />
              <span
                className={`${styles.title} ${item.completed ? styles.titleCompleted : ''}`}
              >
                {item.title}
              </span>
              <button
                type="button"
                className={styles.deleteButton}
                onClick={() => deleteTodo.mutate({ id: item.id })}
                disabled={deleteTodo.isPending}
                aria-label={`Delete "${item.title}"`}
                {...{ 'data-testid': 'home-todos-delete' }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {hasCompleted ? (
        <div className={styles.toolbar}>
          <button
            type="button"
            className={styles.clearButton}
            onClick={() => clearCompleted.mutate()}
            disabled={clearCompleted.isPending}
            {...{ 'data-testid': 'home-todos-clear-completed' }}
          >
            Clear completed
          </button>
        </div>
      ) : null}
    </section>
  );
};
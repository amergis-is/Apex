import { render, screen, fireEvent } from '@testing-library/react';
import { HomeTodosCard } from '../HomeTodosCard';

const mutateCreate = jest.fn();
const mutatePatch = jest.fn();
const mutateDelete = jest.fn();
const mutateClear = jest.fn();

jest.mock('../../hooks/useHomeTodos', () => ({
  useHomeTodos: jest.fn(),
  useCreateHomeTodo: jest.fn(() => ({ mutate: mutateCreate, isPending: false, isError: false })),
  usePatchHomeTodo: jest.fn(() => ({ mutate: mutatePatch, isPending: false })),
  useDeleteHomeTodo: jest.fn(() => ({ mutate: mutateDelete, isPending: false })),
  useClearCompletedHomeTodos: jest.fn(() => ({ mutate: mutateClear, isPending: false })),
}));

import { useHomeTodos } from '../../hooks/useHomeTodos';

const mockedUseHomeTodos = useHomeTodos as jest.Mock;

describe('HomeTodosCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseHomeTodos.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
  });

  it('shows empty state and required test ids', () => {
    render(<HomeTodosCard project="MaxView" />);
    expect(screen.getByTestId('home-todos-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-todos-input')).toBeInTheDocument();
    expect(screen.getByTestId('home-todos-add')).toBeInTheDocument();
    expect(screen.getByText(/no to-dos yet/i)).toBeInTheDocument();
  });

  it('adds a task via the add button', () => {
    render(<HomeTodosCard project="MaxView" />);
    fireEvent.change(screen.getByTestId('home-todos-input'), { target: { value: 'Write tests' } });
    fireEvent.click(screen.getByTestId('home-todos-add'));
    expect(mutateCreate).toHaveBeenCalledWith(
      { title: 'Write tests' },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it('renders rows in API order and supports toggle and delete', () => {
    mockedUseHomeTodos.mockReturnValue({
      data: [
        {
          id: 'b',
          project: 'MaxView',
          title: 'Newest',
          completed: false,
          createdAt: '2026-01-02T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
        {
          id: 'a',
          project: 'MaxView',
          title: 'Older',
          completed: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      isLoading: false,
      isError: false,
    });
    render(<HomeTodosCard project="MaxView" />);
    const rows = screen.getAllByTestId('home-todos-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-todo-id', 'b');

    fireEvent.click(screen.getAllByTestId('home-todos-complete')[0]);
    expect(mutatePatch).toHaveBeenCalledWith({ id: 'b', input: { completed: true } });

    fireEvent.click(screen.getAllByTestId('home-todos-delete')[0]);
    expect(mutateDelete).toHaveBeenCalledWith({ id: 'b' });

    fireEvent.click(screen.getByTestId('home-todos-clear-completed'));
    expect(mutateClear).toHaveBeenCalled();
  });
});
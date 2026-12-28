/**
 * Real-database persistence and isolation for home to-dos.
 */
import './setup';
import { and, eq, like } from 'drizzle-orm';
import { db } from './setup';
import { homeTodos } from '../../src/server/db/schema';
import {
  createHomeTodo,
  listHomeTodos,
  patchHomeTodo,
} from '../../src/server/services/homeTodosService';

const USER_A = 'dev-mock-oid-00000000-0000-0000-0000-000000000000';
const USER_B = 'dev-mock-oid-00000000-0000-0000-0000-000000000001';
const MAXVIEW = 'MaxView';
const MATTERWORX = 'MatterWorx';
const PREFIX = '[HOME-TODOS-INT]';

async function cleanup() {
  await db.delete(homeTodos).where(like(homeTodos.title, `${PREFIX}%`));
}

describe('home todos persistence', () => {
  afterEach(cleanup);

  it('isolates lists per user and project', async () => {
    const aMax = await createHomeTodo(USER_A, MAXVIEW, { title: `${PREFIX} A MaxView` });
    await createHomeTodo(USER_B, MAXVIEW, { title: `${PREFIX} B MaxView` });
    const aMatter = await createHomeTodo(USER_A, MATTERWORX, { title: `${PREFIX} A MatterWorx` });

    const aMaxList = await listHomeTodos(USER_A, MAXVIEW);
    expect(aMaxList.some((t) => t.id === aMax.id)).toBe(true);
    expect(aMaxList.some((t) => t.title.includes('B MaxView'))).toBe(false);

    const bMaxList = await listHomeTodos(USER_B, MAXVIEW);
    expect(bMaxList.some((t) => t.title.includes('B MaxView'))).toBe(true);
    expect(bMaxList.some((t) => t.title.includes('A MaxView'))).toBe(false);

    const aMatterList = await listHomeTodos(USER_A, MATTERWORX);
    expect(aMatterList.some((t) => t.id === aMatter.id)).toBe(true);
    expect(aMatterList.some((t) => t.title.includes('MaxView'))).toBe(false);
  });

  it('returns newest-first order', async () => {
    const older = await createHomeTodo(USER_A, MAXVIEW, { title: `${PREFIX} older` });
    await new Promise((r) => setTimeout(r, 5));
    const newer = await createHomeTodo(USER_A, MAXVIEW, { title: `${PREFIX} newer` });
    const items = await listHomeTodos(USER_A, MAXVIEW);
    const ours = items.filter((t) => t.title.startsWith(PREFIX));
    expect(ours[0]?.id).toBe(newer.id);
    expect(ours[1]?.id).toBe(older.id);
  });

  it('does not patch another users row', async () => {
    const row = await createHomeTodo(USER_A, MAXVIEW, { title: `${PREFIX} owned` });
    await expect(
      patchHomeTodo(USER_B, MAXVIEW, row.id, { completed: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const [still] = await db
      .select()
      .from(homeTodos)
      .where(and(eq(homeTodos.id, row.id), eq(homeTodos.completed, false)));
    expect(still).toBeDefined();
  });
});
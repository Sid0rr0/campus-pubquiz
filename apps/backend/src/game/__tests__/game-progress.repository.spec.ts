import { GameSession } from '@/db/entities/game-session.entity';
import { Quiz } from '@/db/entities/quiz.entity';
import { GameSessionRepository } from '@/db/repositories/game-session.repository';
import { GameProgressRepository } from '@/game/state/game-progress.repository';
import { useTestDatabase } from '@/test-db/test-database';

describe('GameProgressRepository (Postgres integration)', () => {
  const db = useTestDatabase();
  let repository: GameProgressRepository;
  let sessionId: number;

  beforeEach(async () => {
    const em = db.orm.em.fork();
    const quiz = em.create(Quiz, { title: 'Restart Resilience Quiz' });
    const session = em.create(GameSession, { quiz, joinCode: 'ABCDEF' });
    await em.flush();
    sessionId = session.id;
    repository = new GameProgressRepository(
      em.getRepository<GameSession, GameSessionRepository>(GameSession),
    );
  });

  it('returns the default lobby progress and an unset phase timer for a freshly seeded session', async () => {
    const saved = await repository.load(sessionId);

    expect(saved).toEqual({
      progress: {
        status: 'lobby',
        roundIndex: 0,
        questionIndex: 0,
        isLeaderboardVisible: false,
        isJoinOverlayVisible: false,
        revealIndex: 0,
        furthestOpenIndex: -1,
        previousStatus: null,
      },
      livePhaseKey: null,
      phaseStartedAt: null,
      phaseElapsedByKey: {},
      openedQuestionIds: [],
      revealedQuickfireQuestionIds: [],
      highestClueShown: {},
      questionOpenedAt: {},
    });
  });

  it('persists and reloads progress across a simulated restart', async () => {
    await repository.save(sessionId, {
      progress: {
        status: 'question_open',
        roundIndex: 1,
        questionIndex: 2,
        isLeaderboardVisible: true,
        isJoinOverlayVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 2,
      },
      livePhaseKey: null,
      phaseStartedAt: null,
      phaseElapsedByKey: {},
      openedQuestionIds: [],
      revealedQuickfireQuestionIds: [],
      highestClueShown: {},
      questionOpenedAt: {},
    });

    const reloaded = await repository.load(sessionId);
    expect(reloaded?.progress).toEqual({
      status: 'question_open',
      roundIndex: 1,
      questionIndex: 2,
      isLeaderboardVisible: true,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: 2,
      previousStatus: null,
    });
  });

  it('persists and reloads the reveal paging position', async () => {
    await repository.save(sessionId, {
      progress: {
        status: 'reveal',
        roundIndex: 1,
        questionIndex: 2,
        isLeaderboardVisible: false,
        isJoinOverlayVisible: false,
        revealIndex: 3,
        furthestOpenIndex: 0,
      },
      livePhaseKey: null,
      phaseStartedAt: null,
      phaseElapsedByKey: {},
      openedQuestionIds: [],
      revealedQuickfireQuestionIds: [],
      highestClueShown: {},
      questionOpenedAt: {},
    });

    const reloaded = await repository.load(sessionId);
    expect(reloaded?.progress.revealIndex).toBe(3);
  });

  it('normalizes a legacy locked status to question_open on load', async () => {
    // Sessions persisted before block-based locking may still carry 'locked'.
    await db.orm.em
      .getConnection()
      .execute(
        'UPDATE game_sessions SET status = ?, current_round_index = ?, current_question_index = ? WHERE id = ?',
        ['locked', 0, 1, sessionId],
      );

    // A fresh fork, not the identity-mapped `em` from beforeEach, so the
    // raw SQL update above isn't masked by an in-memory cached entity —
    // mirrors how each production request gets its own EntityManager fork.
    const freshRepository = new GameProgressRepository(
      db.orm.em
        .fork()
        .getRepository<GameSession, GameSessionRepository>(GameSession),
    );
    const saved = await freshRepository.load(sessionId);

    expect(saved?.progress).toEqual({
      status: 'question_open',
      roundIndex: 0,
      questionIndex: 1,
      isLeaderboardVisible: false,
      isJoinOverlayVisible: false,
      revealIndex: 0,
      furthestOpenIndex: -1,
      previousStatus: null,
    });
  });

  it('persists and reloads the opened questions', async () => {
    await repository.save(sessionId, {
      progress: {
        status: 'round_intro',
        roundIndex: 1,
        questionIndex: 0,
        isLeaderboardVisible: false,
        isJoinOverlayVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 0,
      },
      livePhaseKey: null,
      phaseStartedAt: null,
      phaseElapsedByKey: {},
      openedQuestionIds: [4, 5, 9],
      revealedQuickfireQuestionIds: [7, 8],
      highestClueShown: { 12: 3 },
      questionOpenedAt: { 12: 1_700_000_000_000 },
    });

    const reloaded = await repository.load(sessionId);
    expect(reloaded?.openedQuestionIds).toEqual([4, 5, 9]);
    expect(reloaded?.revealedQuickfireQuestionIds).toEqual([7, 8]);
    expect(reloaded?.highestClueShown).toEqual({ 12: 3 });
    expect(reloaded?.questionOpenedAt).toEqual({ 12: 1_700_000_000_000 });
  });

  it('loads a row whose opened-questions column is null as an empty list', async () => {
    await db.orm.em
      .getConnection()
      .execute(
        'UPDATE game_sessions SET opened_question_ids = NULL WHERE id = ?',
        [sessionId],
      );
    const freshRepository = new GameProgressRepository(
      db.orm.em
        .fork()
        .getRepository<GameSession, GameSessionRepository>(GameSession),
    );

    const saved = await freshRepository.load(sessionId);

    expect(saved?.openedQuestionIds).toEqual([]);
  });

  it('returns null for a session that does not exist', async () => {
    const saved = await repository.load(999_999_999);
    expect(saved).toBeNull();
  });

  it('persists and reloads the phase timer’s live frontier exactly, epoch-ms precision included', async () => {
    const startedAt = Date.UTC(2026, 0, 1, 12, 0, 0, 123);
    await repository.save(sessionId, {
      progress: {
        status: 'question_open',
        roundIndex: 0,
        questionIndex: 1,
        isLeaderboardVisible: false,
        isJoinOverlayVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 1,
      },
      livePhaseKey: 'q:0:1',
      phaseStartedAt: startedAt,
      phaseElapsedByKey: { 'q:0:0': 12_345 },
      openedQuestionIds: [],
      revealedQuickfireQuestionIds: [],
      highestClueShown: {},
      questionOpenedAt: {},
    });

    const reloaded = await repository.load(sessionId);

    expect(reloaded?.livePhaseKey).toBe('q:0:1');
    expect(reloaded?.phaseStartedAt).toBe(startedAt);
    expect(reloaded?.phaseElapsedByKey).toEqual({ 'q:0:0': 12_345 });
  });

  it('persists a null phase timer (no live frontier, e.g. lobby/rules) as null, not a stale value', async () => {
    await repository.save(sessionId, {
      progress: {
        status: 'question_open',
        roundIndex: 0,
        questionIndex: 0,
        isLeaderboardVisible: false,
        isJoinOverlayVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 0,
      },
      livePhaseKey: 'q:0:0',
      phaseStartedAt: Date.now(),
      phaseElapsedByKey: {},
      openedQuestionIds: [],
      revealedQuickfireQuestionIds: [],
      highestClueShown: {},
      questionOpenedAt: {},
    });

    // A later save with no live frontier (e.g. the quiz moved to an untimed
    // status without ever closing q:0:0) must clear it back to null, not
    // silently keep the stale value from the previous save.
    await repository.save(sessionId, {
      progress: {
        status: 'round_intro',
        roundIndex: 0,
        questionIndex: 0,
        isLeaderboardVisible: false,
        isJoinOverlayVisible: false,
        revealIndex: 0,
        furthestOpenIndex: 0,
      },
      livePhaseKey: 'q:0:0',
      phaseStartedAt: null,
      phaseElapsedByKey: {},
      openedQuestionIds: [],
      revealedQuickfireQuestionIds: [],
      highestClueShown: {},
      questionOpenedAt: {},
    });

    const reloaded = await repository.load(sessionId);
    expect(reloaded?.phaseStartedAt).toBeNull();
  });
});

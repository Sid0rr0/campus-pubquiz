import {
  SOCKET_EVENTS,
  SOCKET_ROOMS,
  type StateViewByRoom,
} from '@campus-pubquiz/types';
import { asSocket, createMockSocket } from '@/game/__tests__/test-utils';
import {
  setupRealStoreGatewayTest,
  type RealStoreGateway,
} from '@/game/__tests__/real-store-test-utils';

const VIDEO_URL = 'https://www.youtube.com/watch?v=rH_Rsl7fjok';

type AdminView = StateViewByRoom[typeof SOCKET_ROOMS.ADMIN];

describe('GameGateway — report media unplayable', () => {
  const harness = setupRealStoreGatewayTest();
  let game: RealStoreGateway;

  beforeEach(async () => {
    game = await harness.createGateway({
      rounds: [
        {
          title: 'Music',
          questions: [
            {
              type: 'free_text',
              prompt: 'Which song is this?',
              answer: 'Some song',
              payload: { mediaUrl: VIDEO_URL },
            },
          ],
        },
      ],
    });
  });

  async function connectDisplay(socketId = 'display-media') {
    const display = createMockSocket(
      SOCKET_ROOMS.DISPLAY,
      {},
      socketId,
      game.joinCode,
    );
    await game.gateway.handleConnection(asSocket(display));
    return display;
  }

  function latestAdminView(): AdminView | undefined {
    return game
      .payloadsTo<AdminView>(SOCKET_ROOMS.ADMIN, SOCKET_EVENTS.STATE_UPDATED)
      .at(-1);
  }

  it('tells /control the video on the big screen is unplayable and turns off its media buttons', async () => {
    const admin = await game.connectAdmin();
    await game.openFirstQuestion(admin);
    const display = await connectDisplay();
    game.clearEmits();

    await expect(
      game.gateway.handleReportMediaUnplayable(asSocket(display), {
        mediaUrl: VIDEO_URL,
      }),
    ).resolves.toMatchObject({ success: true });

    expect(latestAdminView()?.controlAvailability).toMatchObject({
      isMediaUnplayable: true,
      canReplayMedia: false,
      canPauseMedia: false,
    });
  });

  it('refuses Play again on an unplayable video', async () => {
    const admin = await game.connectAdmin();
    await game.openFirstQuestion(admin);
    const display = await connectDisplay();
    await game.gateway.handleReportMediaUnplayable(asSocket(display), {
      mediaUrl: VIDEO_URL,
    });

    await expect(
      game.gateway.handleAdminAction(asSocket(admin), {
        action: 'REPLAY_MEDIA',
      }),
    ).resolves.toMatchObject({ success: false });
  });

  it('broadcasts nothing for a repeat report', async () => {
    const admin = await game.connectAdmin();
    await game.openFirstQuestion(admin);
    const display = await connectDisplay();
    await game.gateway.handleReportMediaUnplayable(asSocket(display), {
      mediaUrl: VIDEO_URL,
    });
    game.clearEmits();

    await game.gateway.handleReportMediaUnplayable(asSocket(display), {
      mediaUrl: VIDEO_URL,
    });

    expect(latestAdminView()).toBeUndefined();
  });

  it('forgets the report when a big screen (re)connects, which tries the video again', async () => {
    const admin = await game.connectAdmin();
    await game.openFirstQuestion(admin);
    const display = await connectDisplay();
    await game.gateway.handleReportMediaUnplayable(asSocket(display), {
      mediaUrl: VIDEO_URL,
    });
    game.clearEmits();

    await connectDisplay('display-reloaded');

    expect(latestAdminView()?.controlAvailability).toMatchObject({
      isMediaUnplayable: false,
      canReplayMedia: true,
    });
  });

  it('leaves the media buttons alone for a link that is not on the big screen', async () => {
    const admin = await game.connectAdmin();
    await game.openFirstQuestion(admin);
    const display = await connectDisplay();
    game.clearEmits();

    await game.gateway.handleReportMediaUnplayable(asSocket(display), {
      mediaUrl: 'https://example.com/other.mp4',
    });

    expect(latestAdminView()?.controlAvailability).toMatchObject({
      isMediaUnplayable: false,
      canReplayMedia: true,
    });
  });

  it('rejects a report from a client that is not the big screen', async () => {
    const admin = await game.connectAdmin();
    await game.openFirstQuestion(admin);
    game.clearEmits();

    await expect(
      game.gateway.handleReportMediaUnplayable(asSocket(admin), {
        mediaUrl: VIDEO_URL,
      }),
    ).resolves.toMatchObject({ success: false });
    expect(latestAdminView()).toBeUndefined();
  });

  it('rejects a report without a link', async () => {
    const display = await connectDisplay();

    await expect(
      game.gateway.handleReportMediaUnplayable(asSocket(display), {
        mediaUrl: '',
      }),
    ).resolves.toMatchObject({ success: false });
  });
});

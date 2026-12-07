import { renderHook, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApiError } from '@/app/lib/auth-api';
import { COOKIE_BLOCKED_MESSAGE, useAuth } from '@/app/lib/use-auth';
import { QueryAuthWrapper } from '@/test-utils/query';

const { mockFetchMe, mockLogin, mockRegister, mockLogout } = vi.hoisted(() => ({
  mockFetchMe: vi.fn(),
  mockLogin: vi.fn(),
  mockRegister: vi.fn(),
  mockLogout: vi.fn(),
}));

vi.mock('@/app/lib/auth-api', async () => {
  const actual =
    await vi.importActual<typeof import('@/app/lib/auth-api')>(
      '@/app/lib/auth-api',
    );
  return {
    ...actual,
    fetchMe: mockFetchMe,
    login: mockLogin,
    register: mockRegister,
    logout: mockLogout,
  };
});

const authUser = {
  id: 1,
  username: 'alice',
  role: 'admin' as const,
  status: 'active' as const,
};

describe('useAuth', () => {
  beforeEach(() => {
    mockFetchMe.mockReset();
    mockLogin.mockReset();
    mockRegister.mockReset();
    mockLogout.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts unauthenticated when there is no valid session cookie', async () => {
    mockFetchMe.mockRejectedValue(
      new AuthApiError('Missing or invalid session cookie', 401),
    );

    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });

    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));
    expect(result.current.user).toBeNull();
  });

  it('rehydrates from a valid session cookie by calling /auth/me', async () => {
    mockFetchMe.mockResolvedValue({ user: authUser });

    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });

    await waitFor(() => expect(result.current.status).toBe('authenticated'));
    expect(result.current.user).toEqual(authUser);
  });

  it('login moves to authenticated', async () => {
    mockFetchMe
      .mockRejectedValueOnce(
        new AuthApiError('Missing or invalid session cookie', 401),
      )
      .mockResolvedValue({ user: authUser });
    mockLogin.mockResolvedValue({ user: authUser });
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    await act(async () => {
      await result.current.login('alice', 'hunter2');
    });

    expect(result.current.status).toBe('authenticated');
    expect(result.current.user).toEqual(authUser);
  });

  it('login whose cookie the browser drops says the cookie is blocked and stays signed out', async () => {
    mockFetchMe.mockRejectedValue(
      new AuthApiError('Missing or invalid session cookie', 401),
    );
    mockLogin.mockResolvedValue({ user: authUser });
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    await act(async () => {
      await expect(result.current.login('alice', 'hunter2')).rejects.toThrow();
    });

    await waitFor(() =>
      expect(result.current.error).toBe(COOKIE_BLOCKED_MESSAGE),
    );
    expect(result.current.status).toBe('unauthenticated');
  });

  it('login whose account check fails for another reason shows that error, not the cookie one', async () => {
    mockFetchMe
      .mockRejectedValueOnce(
        new AuthApiError('Missing or invalid session cookie', 401),
      )
      .mockRejectedValue(new AuthApiError('Could not load account', 500));
    mockLogin.mockResolvedValue({ user: authUser });
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    await act(async () => {
      await expect(result.current.login('alice', 'hunter2')).rejects.toThrow();
    });

    await waitFor(() =>
      expect(result.current.error).toBe('Could not load account'),
    );
  });

  it('login surfaces the AuthApiError message without throwing to the caller silently swallowed', async () => {
    mockFetchMe.mockRejectedValue(
      new AuthApiError('Missing or invalid session cookie', 401),
    );
    mockLogin.mockRejectedValue(
      new AuthApiError('Invalid username or password', 401),
    );
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    await act(async () => {
      await expect(result.current.login('alice', 'wrong')).rejects.toThrow();
    });

    // React Query's notifyManager batches observer notifications onto a
    // microtask, so the mutation's error is not guaranteed to be reflected
    // in `result.current` the instant `mutateAsync`'s promise settles.
    await waitFor(() =>
      expect(result.current.error).toBe('Invalid username or password'),
    );
    expect(result.current.status).toBe('unauthenticated');
  });

  it('clearError resets the error field', async () => {
    mockFetchMe.mockRejectedValue(
      new AuthApiError('Missing or invalid session cookie', 401),
    );
    mockLogin.mockRejectedValue(
      new AuthApiError('Invalid username or password', 401),
    );
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    await act(async () => {
      await expect(result.current.login('alice', 'wrong')).rejects.toThrow();
    });
    await waitFor(() =>
      expect(result.current.error).toBe('Invalid username or password'),
    );

    act(() => {
      result.current.clearError();
    });

    await waitFor(() => expect(result.current.error).toBeNull());
  });

  it('register moves to pending status on success', async () => {
    mockFetchMe.mockRejectedValue(
      new AuthApiError('Missing or invalid session cookie', 401),
    );
    mockRegister.mockResolvedValue({ status: 'pending' });
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('unauthenticated'));

    await act(async () => {
      await result.current.register('alice', 'hunter2');
    });

    expect(result.current.status).toBe('pending');
  });

  it('logout clears local state and revokes the server-side session', async () => {
    mockFetchMe.mockResolvedValue({ user: authUser });
    mockLogout.mockResolvedValue(undefined);
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));

    act(() => {
      result.current.logout();
    });

    // `mutate()` returns immediately without awaiting `execute()` past its
    // first internal `await`, so the mutationFn call is a microtask away —
    // synchronous state (setQueryData/removeQueries) is already flushed,
    // but this needs to poll.
    await waitFor(() => expect(mockLogout).toHaveBeenCalledWith());
    expect(result.current.status).toBe('unauthenticated');
    expect(result.current.user).toBeNull();
  });

  it('logout does not throw when the server-side revoke fails', async () => {
    mockFetchMe.mockResolvedValue({ user: authUser });
    mockLogout.mockRejectedValue(
      new AuthApiError('Invalid or expired session', 401),
    );
    const { result } = renderHook(() => useAuth(), {
      wrapper: QueryAuthWrapper,
    });
    await waitFor(() => expect(result.current.status).toBe('authenticated'));

    act(() => {
      result.current.logout();
    });

    expect(result.current.status).toBe('unauthenticated');
  });

  it('throws when used outside an AuthProvider', () => {
    expect(() => renderHook(() => useAuth())).toThrow(/AuthProvider/);
  });
});

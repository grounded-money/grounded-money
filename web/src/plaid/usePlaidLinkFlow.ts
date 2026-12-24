import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlaidLink } from 'react-plaid-link';
import {
  createLinkToken,
  exchangePublicToken,
  reconnectItem,
} from '../api/plaid';

export interface LinkSession {
  token: string;
  itemId?: string;
  mode: 'create' | 'update';
}

interface PlaidMetadata {
  institution?: { institution_id?: string; name?: string } | null;
  [key: string]: unknown;
}

/**
 * Fetches a link token on demand; render <PlaidLinkHost> with the session
 * to open Plaid Link. onLinked runs after a successful exchange.
 */
export function usePlaidLinkFlow(onLinked: () => void) {
  const [session, setSession] = useState<LinkSession | null>(null);
  const [error, setError] = useState('');
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;

  const start = useCallback(
    async (mode: 'create' | 'update', itemId?: string) => {
      setError('');
      try {
        const { link_token } = await createLinkToken(mode, itemId);
        setSession({ token: link_token, itemId, mode });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not start bank link');
      }
    },
    [],
  );

  const close = useCallback(() => setSession(null), []);

  return { session, error, start, close, onLinked: onLinkedRef.current };
}

export function PlaidLinkHost({
  session,
  onDone,
}: {
  session: LinkSession;
  onDone: (message?: string) => void;
}) {
  const { open, ready } = usePlaidLink({
    token: session.token,
    onSuccess: (publicToken, metadata) => {
      // Update mode (reconnect / add account) returns no public token; mark
      // the item healthy instead.
      if (session.mode === 'update' && session.itemId) {
        reconnectItem(session.itemId)
          .then(() => onDone('Reconnected.'))
          .catch((e) =>
            onDone(e instanceof Error ? e.message : 'Reconnect failed'),
          );
        return;
      }
      const meta = metadata as unknown as PlaidMetadata;
      if (!publicToken) {
        onDone();
        return;
      }
      exchangePublicToken(
        publicToken,
        meta?.institution?.institution_id ?? undefined,
      )
        .then(() => onDone('Bank linked.'))
        .catch((e) =>
          onDone(e instanceof Error ? e.message : 'Link exchange failed'),
        );
    },
    onExit: () => onDone(),
  });

  useEffect(() => {
    if (ready) open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  return null;
}

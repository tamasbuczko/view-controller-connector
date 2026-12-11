/**
 * Observer desk: wipe the active session to an empty ready state.
 * Does NOT mint / activate a new session code — user clicks Aktiválás next.
 */
export async function clearObserverSession(session) {
  try {
    await session.deactivate();
  } catch {
    /* no active session / already idle */
  }
  // deactivate() already clears local identity + resume; keep the WS peer
  // so Aktiválás can session.create without reconnecting.
  try {
    await session.prepare();
  } catch {
    /* ignore */
  }
}

/** @deprecated Use clearObserverSession — no longer mints a new code. */
export async function resetObserverSession(session, _mode = "n-n") {
  await clearObserverSession(session);
  return { sessionCode: "" };
}

/** View / Controller: disconnect and tear down the client session. */
export async function resetClientSession(session) {
  try {
    await session.leave();
  } catch {
    /* ignore */
  }
  await session.destroy();
}

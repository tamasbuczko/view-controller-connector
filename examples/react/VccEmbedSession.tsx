/**
 * Stub — másold a React appba; signaling URL-t a host adja (Autopilot WSS).
 */
import { useEffect, useRef, useState } from "react";
import { createSession, type Session, type VccConfig } from "@vcc/core";

export type VccEmbedSessionProps = {
  config: VccConfig;
  role: "observer" | "view" | "controller";
  sessionCode?: string;
  onMessage?: (name: string, payload: unknown) => void;
};

export function VccEmbedSession({
  config,
  role,
  sessionCode,
  onMessage,
}: VccEmbedSessionProps) {
  const sessionRef = useRef<Session | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [status, setStatus] = useState("idle");

  useEffect(() => {
    const session = createSession(config);
    sessionRef.current = session;
    const offStatus = session.on("status", setStatus);
    const offMsg = session.on("message", (m) => onMessage?.(m.name, m.payload));

    void (async () => {
      await session.prepare();
      if (role === "observer") {
        const created = await session.createAndActivate({ mode: "1-n" });
        setCode(created.sessionCode);
        return;
      }
      if (!sessionCode) return;
      await session.joinWithCode(sessionCode, role);
    })();

    return () => {
      offStatus();
      offMsg();
      void session.destroy();
    };
  }, [config, role, sessionCode, onMessage]);

  return (
    <div data-vcc-embed>
      <div>status: {status}</div>
      {code ? <div>session code: {code}</div> : null}
    </div>
  );
}
import { Session } from '@vcc/core';

type Unmount$2 = () => void;
interface ObserverUiOpts {
    title?: string;
    /**
     * Relative page name for Controller deep-link QR (default: controller.html
     * beside the current observer.html). D3 may pass controller-score.html.
     */
    controllerJoinPath?: string;
}
declare function mountObserver(el: HTMLElement, session: Session, opts?: ObserverUiOpts): Unmount$2;

type Unmount$1 = () => void;
interface ViewUiOpts {
    title?: string;
    /** Extra DOM for host content (e.g. scoreboard). */
    contentEl?: HTMLElement;
    /** If set, join as View after mount (competition deep link). */
    autoJoinCode?: string;
    /**
     * Full-bleed venue display: after join, hide join/header chrome.
     * QR stays available via a slim edge control on video-ref.
     */
    kiosk?: boolean;
}
declare function mountView(el: HTMLElement, session: Session, opts?: ViewUiOpts): Unmount$1;

type Unmount = () => void;
interface ControllerUiOpts {
    title?: string;
    mode?: "score" | "camera";
    /** If set, join as Controller after mount (competition deep link). */
    autoJoinCode?: string;
    /** Competition host tatami id — next-match advances fixture queue. */
    tatamiId?: string;
    /** After join, collapse join panel for cleaner phone UX. */
    compact?: boolean;
}
declare function mountController(el: HTMLElement, session: Session, opts?: ControllerUiOpts): Unmount;

export { type ControllerUiOpts, type ObserverUiOpts, type Unmount$2 as Unmount, type ViewUiOpts, mountController, mountObserver, mountView };

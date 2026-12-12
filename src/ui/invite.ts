import type { EndReason, Status } from '../net/session';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface InviteActions {
  /** Guest: yes, connect me. */
  join(): void;
  cancel(): void;
  tap(): void;
}

const ENDED: Record<EndReason, string> = {
  left: 'Your friend left the game.',
  lost: 'The connection dropped.',
  blocked: "Couldn't connect. One of your networks is blocking it. Try another Wi-Fi, or mobile data.",
  full: 'Someone else is already playing on this link.',
  version: 'One of you has an older copy of the game. Refresh the page on both devices.',
  offline: "Couldn't reach the connection service. Check your internet and try again.",
};

/** The PLAY A FRIEND screen: invite someone, or answer an invite. */
export class Invite {
  private title = $('online-title');
  private text = $('online-text');
  private link = $<HTMLInputElement>('online-link');
  private main = $<HTMLButtonElement>('online-main');
  private copy = $<HTMLButtonElement>('online-copy');
  private press: () => void = () => {};
  /** Shown above "waiting" after a friend leaves. */
  private news = '';

  constructor(private actions: InviteActions) {
    this.main.addEventListener('click', () => {
      actions.tap();
      this.press();
    });
    this.copy.addEventListener('click', () => {
      actions.tap();
      void this.copyLink(this.copy);
    });
    $('online-cancel').addEventListener('click', () => actions.cancel());
    this.link.addEventListener('focus', () => this.link.select());
  }

  /** Host: hand out the link. */
  host(link: string) {
    this.news = '';
    this.title.textContent = 'PLAY A FRIEND';
    this.link.value = link;
    this.link.hidden = false;
    // Phones get their own share sheet; everyone can copy.
    const canShare = document.body.classList.contains('touch') && !!navigator.share;
    this.copy.hidden = !canShare;
    if (canShare) {
      this.button('SEND LINK', () => {
        void navigator.share({ title: 'Half Court', text: 'Play me 1v1:', url: link }).catch(() => {});
      });
    } else {
      this.button('COPY LINK', () => void this.copyLink(this.main));
    }
    this.status('starting');
  }

  /** Guest: opened from an invite. */
  invited() {
    this.plain('YOU GOT INVITED', "A friend wants to play you 1v1. Pick your look first if you like, they'll see it.");
    this.button('JOIN', () => this.actions.join());
  }

  /** Guest: the line dropped, and we're already trying to get back in. */
  rejoining() {
    this.plain('RECONNECTING', 'The connection dropped. Getting you back in...');
    this.main.hidden = true;
  }

  joining() {
    this.plain('JOINING', '');
    this.main.hidden = true;
    this.status('starting');
  }

  status(s: Status) {
    const say: Record<Status, string> = {
      starting: 'Connecting...',
      waiting: `${this.news || 'Send this link to a friend.'} The game starts when they join. Keep this page open.`,
      joining: 'Connecting to your friend...',
      asleep: "Your friend isn't there right now. Ask them to open the game again. Still trying...",
    };
    this.text.textContent = say[s];
  }

  /** Host: the friend is gone, and the same link still works. */
  friendGone(reason: EndReason) {
    this.news = `${ENDED[reason]} The same link still works.`;
    this.status('waiting');
  }

  /** It's over for this screen: say why and offer another try. */
  problem(reason: EndReason, again: () => void) {
    this.plain(reason === 'left' ? 'GAME OVER' : 'NOT CONNECTED', ENDED[reason]);
    this.button('TRY AGAIN', again);
  }

  private plain(title: string, text: string) {
    this.title.textContent = title;
    this.text.textContent = text;
    this.link.hidden = true;
    this.copy.hidden = true;
  }

  private button(label: string, press: () => void) {
    this.main.hidden = false;
    this.main.textContent = label;
    this.press = press;
  }

  private async copyLink(b: HTMLButtonElement) {
    let ok = true;
    try {
      await navigator.clipboard.writeText(this.link.value);
    } catch {
      this.link.focus();
      this.link.select();
      ok = document.execCommand('copy');
    }
    const said = (b.textContent = ok ? 'COPIED!' : 'COPY IT FROM THE BOX');
    window.setTimeout(() => {
      if (b.textContent === said) b.textContent = 'COPY LINK';
    }, 1800);
  }
}

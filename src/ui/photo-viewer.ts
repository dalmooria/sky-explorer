// 실제 사진 화면: 관측 대상의 실제 사진(우주 망원경, 천문대, 별지기)을 크레딧, 조건, 바꾼 것과 함께 보여 주는 대화 상자.
// 화면 조율자에 'modal' 로 등록한다(내 위치 대화 상자와 같다): 뒤의 모든 것을 막고, Escape 와 "닫기"로 닫고, Tab 은 안에 가둔다.
// 사진은 열 때 처음 받는다: <img> 는 열 때 만들고 닫을 때 지운다. 주소는 같은 출처(photoUrl)다.
// 크레딧, 조건, 바꾼 것은 사진 바로 아래에 늘 보인다(접지 않는다). 주소는 자료 출처 화면처럼 링크가 아니라 고를 수 있는 글이다.
// 모든 글은 textContent 로만 넣는다.
import { PHOTO_FAILED, PHOTO_INTRO, PHOTO_LOADING, photoFor as defaultPhotoFor, photoUrl as defaultPhotoUrl, type Photo } from '../photos/photos';
import { targetById } from '../targets/targets';
import { button, div } from './dom';
import type { CloseReason, Overlays } from './overlays';

export interface PhotoViewer {
  /** 그 대상의 사진을 연다. 사진이 없거나 이미 열려 있으면 열지 않고 false. returnFocus: 사용자가 닫았을 때(닫기, Escape) 부른다. */
  open(targetId: string, opts?: { returnFocus?: () => void }): boolean;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface PhotoViewerDeps {
  container: HTMLElement;
  overlays: Pick<Overlays, 'register'>;
  /** 시험이 바꿔 끼운다. */
  photoFor?: (targetId: string) => Photo | undefined;
  photoUrl?: (p: Photo) => string;
}

let instanceCount = 0;

function el<K extends 'p' | 'h2' | 'code' | 'li' | 'ul' | 'span'>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function createPhotoViewer(deps: PhotoViewerDeps): PhotoViewer {
  const findPhoto = deps.photoFor ?? defaultPhotoFor;
  const urlOf = deps.photoUrl ?? defaultPhotoUrl;
  const uid = `pv${++instanceCount}`;

  const root = div('photo-viewer');
  root.hidden = true;
  const box = div('pv-dialog');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const head = div('pv-head');
  const title = el('h2', 'pv-title');
  title.id = `${uid}-title`;
  title.tabIndex = -1;
  box.setAttribute('aria-labelledby', title.id);
  const closeBtn = button('ctl-btn pv-close', '닫기');
  head.append(title, closeBtn);
  const body = div('pv-body');
  const intro = el('p', 'pv-intro', PHOTO_INTRO);
  const frame = div('pv-frame');
  const status = el('p', 'pv-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  frame.append(status);
  const text = div('pv-text');
  const desc = el('p', 'pv-desc');
  const credit = el('p', 'pv-credit');
  const licence = el('p', 'pv-licence');
  const change = el('p', 'pv-change');
  const urls = el('ul', 'pv-urls');
  text.append(desc, credit, licence, change, urls);
  body.append(intro, frame, text);
  box.append(head, body);
  root.append(box);
  deps.container.append(root);

  let isOpen = false;
  let destroyed = false;
  let img: HTMLImageElement | null = null;
  let returnFocus: (() => void) | undefined;
  const overlay = deps.overlays.register('photo-viewer', 'modal', (reason) => close(reason));
  closeBtn.addEventListener('click', () => close('user'));

  function setStatus(t: string): void {
    status.textContent = t;
    status.hidden = t === '';
  }

  function dropImage(): void {
    if (!img) return;
    img.removeAttribute('src'); // 받는 중이면 그만 받는다(빈 src 는 문서를 다시 부를 수 있어 쓰지 않는다)
    img.remove();
    img = null;
  }

  function urlItem(label: string, url: string): HTMLLIElement {
    const li = el('li', 'pv-urls-item');
    li.append(el('span', 'pv-url-label', `${label}: `), el('code', 'pv-url', url));
    return li;
  }

  /** 초점을 대화 상자 안에 가둔다. Escape 는 화면 조율자가 맡는다. */
  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Tab') return;
    const items = [...box.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!box.contains(active) || active === title) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function open(targetId: string, opts: { returnFocus?: () => void } = {}): boolean {
    if (isOpen || destroyed) return false;
    const p = findPhoto(targetId);
    if (!p) return false;
    const name = targetById(targetId)?.nameKo ?? targetId;
    isOpen = true;
    returnFocus = opts.returnFocus;
    title.textContent = name;
    desc.textContent = p.descKo;
    credit.textContent = `크레딧: ${p.credit}`;
    licence.textContent = `조건: ${p.licence}`;
    change.textContent = `바꾼 것: ${p.changeKo}`;
    urls.replaceChildren(urlItem('사진이 실린 곳', p.pageUrl), urlItem('조건의 주소', p.licenceUrl), ...(p.termsUrl ? [urlItem('사이트의 사용 조건', p.termsUrl)] : []));

    // 사진은 지금 처음 받는다. 받는 동안과 받지 못했을 때를 알린다. 닫은 뒤에 온 알림은 그 그림이 이미 지워져 무시된다.
    const image = document.createElement('img');
    image.className = 'pv-img';
    image.alt = `${name}의 실제 사진`;
    image.width = p.width;
    image.height = p.height;
    image.decoding = 'async';
    image.addEventListener('load', () => {
      if (img === image) setStatus('');
    });
    image.addEventListener('error', () => {
      if (img !== image) return;
      image.hidden = true;
      setStatus(PHOTO_FAILED);
    });
    img = image;
    setStatus(PHOTO_LOADING);
    frame.prepend(image);
    image.src = urlOf(p);

    root.hidden = false;
    body.scrollTop = 0;
    document.addEventListener('keydown', onKey, true);
    overlay.opened();
    title.focus();
    return true;
  }

  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    document.removeEventListener('keydown', onKey, true);
    dropImage();
    setStatus('');
    root.hidden = true;
    overlay.closed();
    const back = returnFocus;
    returnFocus = undefined;
    if (reason === 'user') back?.();
  }

  return {
    open,
    close: () => close('user'),
    isOpen: () => isOpen,
    destroy() {
      if (destroyed) return;
      if (isOpen) close('parent');
      destroyed = true;
      root.remove();
    },
  };
}

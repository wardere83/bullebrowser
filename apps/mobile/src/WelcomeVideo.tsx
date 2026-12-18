import { useEffect, useRef, useState } from 'react';
import filmUrl from '../../desktop/src/renderer/assets/bullebrowser-film.mp4';
import posterUrl from '../../desktop/src/renderer/assets/bullebrowser-film-poster.jpg';

export function WelcomeVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncPlayback = () => {
      if (preference.matches) player.pause();
      else void player.play().catch(() => {});
    };
    syncPlayback();
    preference.addEventListener('change', syncPlayback);
    return () => preference.removeEventListener('change', syncPlayback);
  }, []);

  return failed ? (
    <img className="welcome-video" src={posterUrl} alt="BulleBrowser browsing walkthrough" />
  ) : (
    <video
      ref={video}
      className="welcome-video"
      src={filmUrl}
      poster={posterUrl}
      controls={false}
      disablePictureInPicture
      disableRemotePlayback
      muted
      loop
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
      aria-label="BulleBrowser browsing walkthrough"
    />
  );
}

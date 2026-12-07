import avatarLucysUrl from '../assets/images/avatar_lucy_ship_1796614811762.jpg';
import avatarNikolaUrl from '../assets/images/avatar_nikola_sunlit_1796646119019.jpg';
import avatarOperatorUrl from '../assets/images/avatar_operator_vault_1796645917724.jpg';
import ue5OrbitalBayUrl from '../assets/images/ue5_orbital_bay_1796614811633.jpg';

export const MEDIA_ASSETS = {
  avatar_nikola: avatarNikolaUrl,
  avatar_operator: avatarOperatorUrl,
  avatar_lucy_ship: avatarLucysUrl,
  ue5_orbital_bay: ue5OrbitalBayUrl,
} as const;

export type MediaAssetKey = keyof typeof MEDIA_ASSETS;

export function resolveMediaAssetUrl(keyOrUrl?: string): string {
  if (!keyOrUrl) return '';
  if (keyOrUrl in MEDIA_ASSETS) {
    return MEDIA_ASSETS[keyOrUrl as MediaAssetKey];
  }
  return keyOrUrl;
}

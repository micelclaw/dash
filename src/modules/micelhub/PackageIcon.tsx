import { useState } from 'react';
import { BookOpen, Boxes, Puzzle } from 'lucide-react';
import { AppIcon, resolveManifestIcon } from '@/components/shared/AppIcon';
import type { CatalogPresentation } from '@/types/catalog';
import type { CommonCatalogEntry } from './common-catalog.types';

export function PackageIcon({entry, manifest, size=23}:{entry?:CommonCatalogEntry; manifest?:CatalogPresentation; size?:number}) {
  const [failed, setFailed] = useState<string[]>([]);
  const own = manifest ?? entry?.native?.registry;
  if (own) return <AppIcon {...resolveManifestIcon(own)} size={size}/>;
  const src = [entry?.icon_url, entry?.owner_image_url].find(url => url && !failed.includes(url));
  if (src) return <img alt="" crossOrigin={src.startsWith("https://clawhub.ai/api/") ? "anonymous" : undefined} src={src} width={size} height={size} style={{width:size,height:size}} className="shrink-0 object-contain"
    referrerPolicy="no-referrer" onError={()=>setFailed(previous=>[...previous,src])}/>;
  const Icon = entry?.family === 'native-skill' ? BookOpen : entry?.family === 'native-bundle' ? Boxes : Puzzle;
  return <Icon aria-hidden size={size} data-package-icon="family"/>;
}

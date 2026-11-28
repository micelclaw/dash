export const ENTITY_PART = 'micelclaw-record-id';
export const ENTITY_PARENT = 'micelclaw-parent-id';

export type NativeEntityLink = {
  type: string;
  label: string;
  color: string;
  icon: string;
  href: string;
  compositeHref?: string;
};

export type NativeChatPresentation = {
  version: 1;
  visibility: {
    preset: 'minimal' | 'default' | 'verbose' | 'custom';
    enabledOverrides?: string[];
    disabledOverrides?: string[];
  };
  entities: NativeEntityLink[];
};

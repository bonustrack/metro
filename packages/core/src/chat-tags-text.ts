const TAG = /[<\uFF1C\uFE64](?=[\s/\uFF0F]*(?:chat|session|agent)[\p{Pd}\p{Cf}\s_]*(?:message|history))/giu;

export const neutralTags = (text: string): string => text.replace(TAG, '&lt;');

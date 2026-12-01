import { type ReactNode } from 'react';
import { FormField } from './FormField.js';
import { GROW } from '../lib/style.js';

const EDITOR = { minHeight: 420, lineHeight: 22 } as const;
const NO_ASSIST = { multiline: true, autoCapitalize: 'none', autoCorrect: false, spellCheck: false } as const;

interface TextEditorProps {
  label: string;
  name: string;
  value: string;
  disabled: boolean;
  onChangeText: (text: string) => void;
}

export function TextEditor({ label, name, value, disabled, onChangeText }: TextEditorProps): ReactNode {
  return <FormField label={label} name={name} value={value} disabled={disabled} onChangeText={onChangeText} style={[GROW, EDITOR]} inputProps={NO_ASSIST} />;
}

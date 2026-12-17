import type { Options } from '@anthropic-ai/claude-agent-sdk';

export const SKILL_TOOL_OFF: readonly string[] = ['Skill'];

export const UNUSED_TOOLS_OFF: readonly string[] = ['Workflow', 'ScheduleWakeup', 'ReportFindings'];

export const NATIVE_SKILLS_OFF: Pick<Options, 'managedSettings'> = { managedSettings: { strictPluginOnlyCustomization: ['skills'] } };

export const BUNDLED_SKILLS_OFF: Readonly<Record<string, string>> = { CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1' };

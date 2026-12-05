export interface MetroSkill {
  name: string;
  description: string;
  serverOnly: boolean;
}

export const METRO_OWN_SKILLS: readonly MetroSkill[] = [
  { name: 'metro', description: "The standing rules of an agent with a server: delegate, relay, answer over chat. Metro gives them to the agent's session at every start.", serverOnly: true },
  { name: 'stage', description: 'How to use Stage channels (XMTP groups) through Metro: channels, members, messages, frames and wallet cards.', serverOnly: false },
  { name: 'memory', description: 'How the agent keeps its long-term memory: the layout, the rules for notes and the daily routine that files each day.', serverOnly: false },
];

export const metroSkillsFor = (server: boolean): MetroSkill[] => METRO_OWN_SKILLS.filter((skill) => server || !skill.serverOnly);

export const METRO_SLASH_SKILLS: readonly MetroSkill[] = METRO_OWN_SKILLS.filter((skill) => !skill.serverOnly);

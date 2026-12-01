import { type ReactNode, useState } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { Button } from '@stage-labs/kit/react-native/button';
import { Text } from '@stage-labs/kit/react-native/text';
import { FieldLabel } from './FieldLabel.js';
import { FormField } from './FormField.js';
import { carriesCodeAndState, type ConnectionRow } from '@metro-labs/client/api/model';
import { beginOrgGeminiLogin, finishOrgGeminiLogin } from '@metro-labs/client/api/org-models';
import { GROW } from '../lib/style.js';
import { useSignInTab } from './sign-in-tab.js';
import { FIELD_WIDTH, PasteAddress, SignedInAs, SignInLink } from './ProviderSignIn.js';

type Color = 'primary' | 'secondary';

const SIGN_IN_LINK = 'Open the Google sign-in';
const START_FAILED = 'Could not start the Google sign-in.';
const PLAN_NOTE = 'Needs a personal Google account with a Google AI plan, and uses that plan.';
const RISK_NOTE = "This is not an official sign-in. Metro presents itself as Google's Antigravity app, which Google does not allow, and Google can suspend the account's access for it.";
const LEAVE_NOTE = "After you sign in, Google opens a localhost page that will not load. That is normal: copy that page's whole address and paste it here.";
const PASTE_HINT = 'Metro finishes the sign-in as soon as you paste the address. A new account can take a minute.';
const SIGN_IN_AGAIN = 'Signed out. Sign in again below. The model order stays.';

function GoogleFlow({ color, id, onDone }: { color: Color; id: string; onDone: () => void }): ReactNode {
  const [project, setProject] = useState('');
  const { starting, started, link, error, start } = useSignInTab(() => beginOrgGeminiLogin(id, project), (url) => url, START_FAILED);
  return (
    <Column gap={10}>
      <Column maxWidth={FIELD_WIDTH}>
        <FormField label="Google Cloud project (optional)" name="gemini-project" value={project} placeholder="Only for a Gemini Code Assist licence" onChangeText={setProject} style={GROW} />
      </Column>
      <SignInLink link={link} label={SIGN_IN_LINK}>
        <Button size="md" color={color} label="Sign in with Google" loading={starting} disabled={starting} onPress={start} />
      </SignInLink>
      <Text size="md" color="secondary">
        {LEAVE_NOTE}
      </Text>
      {started === null ? null : (
        <PasteAddress
          hint={PASTE_HINT}
          name="gemini-callback"
          placeholder="http://localhost:51121/oauth-callback?code=…&state=…"
          ready={carriesCodeAndState}
          finish={finishOrgGeminiLogin}
          onDone={onDone}
        />
      )}
      {error !== null ? <Text size="md" color="danger">{error}</Text> : null}
    </Column>
  );
}

export function GeminiConnect({ gemini, onDone }: { gemini: ConnectionRow | null; onDone: () => void }): ReactNode {
  return (
    <Column gap={4}>
      <FieldLabel>Google account</FieldLabel>
      {gemini !== null && !gemini.signedOut ? (
        <SignedInAs connection={gemini}>
          <Text size="md" color="secondary">
            {RISK_NOTE}
          </Text>
          <GoogleFlow color="secondary" id={gemini.id} onDone={onDone} />
        </SignedInAs>
      ) : (
        <Column gap={10}>
          <Text size="md" color={gemini === null ? 'secondary' : 'danger'}>
            {gemini === null ? PLAN_NOTE : SIGN_IN_AGAIN}
          </Text>
          <Text size="md" color="secondary">
            {RISK_NOTE}
          </Text>
          <GoogleFlow color="primary" id={gemini?.id ?? ''} onDone={onDone} />
        </Column>
      )}
    </Column>
  );
}

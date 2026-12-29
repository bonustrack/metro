import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Text } from '@stage-labs/kit/react-native/text';
import { closeReport, type ReportedReply } from '@metro-labs/client/api/admin';
import { Modal } from '../Modal.js';
import { Actions } from '../ui/Actions.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ADMIN_REPORTS_KEY, useAdminReports } from '../../lib/admin-queries.js';
import { agoWords } from '../../lib/admin-table.js';
import { queryError } from '../../lib/queries.js';
import { REASON_WORDS } from '../../lib/report-words.js';
import { useAction } from '../../lib/use-action.js';

const SHOWN = 5;
const UNREADABLE = 'This reply could not be read.';

function OpenReport({ report, onClose }: { report: ReportedReply; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const { busy, error, run } = useAction();
  const close = (): void => {
    if (!busy) onClose();
  };
  const done = (): void => {
    run(async () => {
      await closeReport(report.id);
      await client.invalidateQueries({ queryKey: ADMIN_REPORTS_KEY });
      onClose();
    }, 'The report was not removed.');
  };
  return (
    <Modal title={REASON_WORDS[report.reason]} open onClose={close}>
      <Column gap={20}>
        <Text size="md" selectable>{report.text ?? UNREADABLE}</Text>
        <Actions error={error} note="Done removes this report." cancel={{ label: 'Close', onPress: close, disabled: busy }} main={{ label: 'Done', busy, onPress: done }} />
      </Column>
    </Modal>
  );
}

export function ReportedReplies({ now }: { now: number }): ReactNode {
  const { data, error, refetch } = useAdminReports();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReportedReply | null>(null);
  if (data === undefined) return error === null ? null : <ErrorState title="Could not read the reported replies" text={queryError(error, 'Metro did not answer.')} onRetry={refetch} />;
  if (data.length === 0) return null;
  const hidden = all ? 0 : Math.max(0, data.length - SHOWN);
  return (
    <Group label="Reported replies" note={hidden > 0 ? <Button size="sm" color="secondary" label={`Show ${String(hidden)} more`} onPress={() => { setAll(true); }} /> : undefined}>
      {(all ? data : data.slice(0, SHOWN)).map((report) => (
        <Item key={report.id} title={REASON_WORDS[report.reason]} subtitle={report.text ?? UNREADABLE} value={agoWords(report.at, now)} valueTone="secondary" onPress={() => { setOpen(report); }} />
      ))}
      {open === null ? null : <OpenReport report={open} onClose={() => { setOpen(null); }} />}
    </Group>
  );
}

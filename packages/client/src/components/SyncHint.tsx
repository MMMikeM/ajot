import { useState } from "react";
import { CloudOff } from "lucide-react";
import { useAuthToken } from "~/lib/auth/token";
import { HintRow } from "~/components/HintRow";
import { Link } from "~/components/ui/link";
import { useTasks } from "~/lib/db/hooks";

const DISMISSED_KEY = "newtab-todo-sync-hint-dismissed-until";
const DISMISS_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export function SyncHint() {
  const token = useAuthToken();
  const { data: tasks = [] } = useTasks();
  const [dismissed, setDismissed] = useState(() => {
    const until = localStorage.getItem(DISMISSED_KEY);
    return until !== null && Date.now() < Number(until);
  });

  if (token || tasks.length === 0 || dismissed) return null;

  return (
    <HintRow
      icon={<CloudOff />}
      onDismiss={() => {
        localStorage.setItem(DISMISSED_KEY, String(Date.now() + DISMISS_DURATION_MS));
        setDismissed(true);
      }}
    >
      Saved on this device. <Link to="/auth">Sign in to sync across devices</Link>
    </HintRow>
  );
}

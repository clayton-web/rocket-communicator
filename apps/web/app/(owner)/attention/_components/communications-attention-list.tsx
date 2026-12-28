import type { CommunicationsAttentionItem } from '@/lib/attention/communications-service';
import { EmptyState } from '../../_components/empty-state';
import { StatusBadge } from '../../_components/status-badge';
import styles from '../attention.module.css';
import { decideCommunicationsAttentionAction } from '../actions';

function sourceLabel(source: CommunicationsAttentionItem['source']): string {
  return source === 'google_messages' ? 'Text' : 'Email';
}

export function CommunicationsAttentionList({ items }: { items: CommunicationsAttentionItem[] }) {
  return (
    <section aria-labelledby="attention-communications-heading">
      <h2 id="attention-communications-heading" className={styles.sectionTitle}>
        Important emails and texts
      </h2>
      <p className={styles.sectionDescription}>
        Professional communications Rocket recognized from Email Intelligence and Messages
        Intelligence. Keep, Later, and Dismiss stay on this list. Nothing is sent from here.
      </p>
      {items.length === 0 ? (
        <EmptyState
          message="No communications need you"
          explanation="Eligible emails and texts will appear here after they are recognized."
        />
      ) : (
        <ul className={styles.list}>
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <div>
                <StatusBadge label={sourceLabel(item.source)} />
                <StatusBadge label={item.attentionLevel} />
                <strong>{item.sender}</strong>
                {item.preview ? <p>{item.preview}</p> : null}
              </div>
              <div>
                <form action={decideCommunicationsAttentionAction}>
                  <input type="hidden" name="communicationEventId" value={item.id} />
                  <button type="submit" name="decision" value="keep">
                    Keep
                  </button>
                  <button type="submit" name="decision" value="later">
                    Later
                  </button>
                  <button type="submit" name="decision" value="dismiss">
                    Dismiss
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

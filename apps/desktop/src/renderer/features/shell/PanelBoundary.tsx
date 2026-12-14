import { Component, type ErrorInfo, type ReactNode } from 'react';
import { asError, reportBoundaryError } from '../../reportUncaught';

/**
 * The safety net around each panel: a stage tab, a dock tool, a fly-out, a pop-up. An error
 * thrown while one of them draws used to unmount the whole window. Here it stops at the panel:
 * the panel says it stopped and offers to try again, the rest of the console keeps running
 * (the fight, the TV, the music), and what went wrong is written to the log.
 *
 * It catches errors in drawing only. A failed save or a rejected promise is the feature's own
 * to show as a banner, as before.
 */
interface Props {
  /** The panel's title, as the DM knows it. */
  name: string;
  /**
   * Show nothing in its place: for a view that only repeats what another panel keeps (the roll
   * floats repeat the roll log's Table tab). The error is still logged.
   */
  quiet?: boolean;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class PanelBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: asError(error) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    reportBoundaryError(this.props.name, error, info);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <div className="banner error wraps panel-crash" role="alert" data-testid="panel-crash">
        <span>
          <strong>{this.props.name} hit a problem and stopped.</strong> The rest of Trifold is still
          running. <span className="panel-crash-detail">{error.message}</span>
        </span>
        <span className="row">
          <button
            type="button"
            className="btn small"
            onClick={() => this.setState({ error: null })}
          >
            Try again
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => void window.trifold.app.openLogsFolder()}
          >
            Open logs folder
          </button>
        </span>
      </div>
    );
  }
}

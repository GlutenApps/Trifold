import { Component, type ReactNode } from 'react';

/**
 * The phone page's open tool. The page shows what others sent (records, handouts), so a card
 * that cannot be drawn must not blank the whole page: the tool says so, and the map, HP and the
 * other tools keep working. Opening another tool starts it again (Playing keys it by tool).
 */
interface Props {
  /** The tool's name, as its tab shows it. */
  name: string;
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export class ToolBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="pc-tool-crash" role="alert">
        <p className="pc-hint">
          {this.props.name ? `${this.props.name} can’t be shown.` : 'This can’t be shown.'} The map
          and the other tools still work.
        </p>
        <button
          type="button"
          className="pc-btn ghost"
          onClick={() => this.setState({ failed: false })}
        >
          Try again
        </button>
      </div>
    );
  }
}

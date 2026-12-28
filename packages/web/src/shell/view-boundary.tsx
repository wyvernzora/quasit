import { Component, type ReactNode } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { TextLink } from "../controls/text-link.js";

import { afterAddress, afterError, type BoundaryState } from "./boundary-state.js";

interface Props {
  /** The address in view: a new one shows its screen again. */
  readonly at: string;
  readonly children: ReactNode;
}

/**
 * The screen in view, or the error it threw while rendering with a link that reloads the page, so that no render error
 * blanks the console: the sidebar and the header stay, and another address shows its screen again.
 */
export class ViewBoundary extends Component<Props, BoundaryState> {
  override state: BoundaryState = { at: this.props.at };

  static getDerivedStateFromProps = afterAddress;

  static getDerivedStateFromError = afterError;

  override render() {
    const { error } = this.state;
    if (error === undefined) {
      return this.props.children;
    }
    return (
      <Page label="Error">
        <PageHeader title="This screen could not be shown" />
        <p role="alert" className="font-mono text-bad">
          {error}
        </p>
        <p>
          <TextLink
            href={location.href}
            onClick={event => {
              event.preventDefault();
              location.reload();
            }}
          >
            Reload the page
          </TextLink>
        </p>
      </Page>
    );
  }
}

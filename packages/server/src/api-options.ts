/** What the HTTP API lets a client do beyond reading and running, each off unless given. */
export interface ApiOptions {
  /**
   * Let a request to the HTTP API carry an overlay of changed task files, which the server loads in place of what it
   * reads for that request alone. Without it, a request that carries one is refused before anything is loaded.
   */
  readonly overlays?: boolean;
  /**
   * Let `POST /files` write a checked overlay into the working tree. A server that runs a commit, with `ref`, has no
   * working tree to write, so start-up refuses both.
   */
  readonly save?: boolean;
  /**
   * Keep named drafts of changed task files on the deployed commit, which the HTTP API reads and writes under `/drafts`.
   * Only with `ref`: a server that reads a working tree has no deployed commit, so start-up refuses it without one.
   */
  readonly publish?: boolean;
}

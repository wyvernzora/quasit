/** What the HTTP API lets a client do beyond reading and running, each off unless given. */
export interface ApiOptions {
  /**
   * Let a request to the HTTP API carry an overlay of changed task files, which the server loads in place of what it
   * reads for that request alone. Without it, a request that carries one is refused before anything is loaded.
   */
  readonly overlays?: boolean;
  /**
   * Keep one draft of changed task files on the deployed commit, which the HTTP API reads and writes at `/draft`.
   * Only with `ref`: a server that reads a working tree has no deployed commit, so start-up refuses it without one.
   */
  readonly publish?: boolean;
}

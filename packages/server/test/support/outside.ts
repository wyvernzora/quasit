import { networkInterfaces } from "node:os";

/** An address of this machine that is not loopback, where what comes from another machine arrives. */
export const outside = Object.values(networkInterfaces())
  .flat()
  .find(address => address?.family === "IPv4" && !address.internal)?.address;

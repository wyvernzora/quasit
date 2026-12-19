import type { ICredentialType, INodeProperties } from "n8n-workflow";

export const credentialName = "quasitApi";

export class QuasitApi implements ICredentialType {
  name = credentialName;
  displayName = "Quasit API";
  documentationUrl = "https://github.com/wyvernzora/quasit#n8n-discovery";

  properties: INodeProperties[] = [
    {
      displayName: "Host",
      name: "host",
      type: "string",
      default: "127.0.0.1",
      required: true,
      description: "Worker hostname or IP address without a scheme or port",
    },
    {
      displayName: "Port",
      name: "port",
      type: "number",
      typeOptions: { minValue: 1, maxValue: 65535 },
      default: 7421,
      required: true,
    },
    {
      displayName: "Bearer Token",
      name: "token",
      type: "string",
      typeOptions: { password: true },
      default: "",
      required: true,
      description: "Shared Quasit worker token. Provider credentials stay on the worker.",
    },
    {
      displayName: "Use TLS",
      name: "tls",
      type: "boolean",
      default: false,
      description: "Whether to verify the worker over TLS. Required unless the host is 127.0.0.1 or ::1.",
    },
    {
      displayName: "TLS Server Name",
      name: "servername",
      type: "string",
      default: "",
      displayOptions: { show: { tls: [true] } },
      description: "DNS name on the worker certificate. Leave blank to verify the host.",
    },
    {
      displayName: "CA Certificate",
      name: "ca",
      type: "string",
      typeOptions: { rows: 6 },
      default: "",
      displayOptions: { show: { tls: [true] } },
      description: "PEM certificate for a private issuer. Leave blank to use the default trust store.",
    },
  ];
}

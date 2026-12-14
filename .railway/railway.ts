import { defineRailway, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "abylai-crm";
export default defineRailway(() => {
  const AbylaiCRM = service("Abylai CRM", {
    build: { builder: "DOCKERFILE" },
    start: "npm start",
    healthcheck: "/api/health",
    replicas: { "europe-west4-drams3a": 1 },
    networking: { privateNetworkEndpoint: "abylai-crm" },
  });

  return project("passionate-blessing", {
    variables: { managed: false },
    resources: [AbylaiCRM],
  });
});

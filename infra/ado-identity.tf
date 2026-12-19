# Azure DevOps identity for Apex (design-docs/playbooks-part-4.md, WS-3). Named "Apex" so Azure DevOps shows it as Apex.
#
# The App Service and the repo-read container attach this identity and request Entra tokens for
# Azure DevOps with it when ADO_AUTH_MODE = managed_identity. The ADO admin must add this identity
# to the organization (Basic access, project Contributors, repo permissions) before the mode is
# switched. Until then ADO_AUTH_MODE stays pat and ADO_PAT keeps working.

resource "azurerm_user_assigned_identity" "ado" {
  name                = "Apex"
  location            = local.app_service_location
  resource_group_name = local.app_resource_group_name
  tags                = merge(var.tags, { Environment = var.environment, Workload = "azure-devops" })
}

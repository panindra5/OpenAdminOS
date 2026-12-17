# Revoke user sign-in sessions

Select one Entra member user and review a plan to revoke their sign-in sessions.
After typed confirmation, OpenAdminOS uses the signed-in administrator's delegated
permissions to call Microsoft Graph. The action can take several minutes and does
not disable the account. Microsoft Graph does not revoke an external user's
sessions in their home organization. This agent does not accept guest users.

Graph permissions: `User.Read.All` to verify the user, and
`User.RevokeSessions.All` to apply the reviewed action. The signed-in administrator
must also have an appropriate Entra role. Run again after changing organization
or user selection.

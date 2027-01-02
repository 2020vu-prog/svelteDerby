const {
    getNamedRoles,
    getRolePermissions,
} = require("../../backend/modules/lambdaDerby/src/shared/PermissionLookup.js");

// Every logged-in user has this one, so it says nothing about a role.
const EVERYONE = "Anonymous";

/**
 * Roles nested under the roles that include all of their permissions, worked
 * out from the permissions the backend checks. A role that fits under more
 * than one other role appears under each.
 *
 * @returns {Array<{role: string, adds: string[], includes: Array}>} `adds` is
 * what the role allows beyond the roles it includes.
 */
export function buildRoleTree() {
    const permissions = Object.fromEntries(
        getNamedRoles().map((role) => [
            role,
            getRolePermissions([role]).filter((name) => name !== EVERYONE),
        ])
    );
    const roles = Object.keys(permissions).sort((a, b) =>
        a.toLowerCase().localeCompare(b.toLowerCase())
    );
    const isWithin = (role, other) =>
        permissions[role].length < permissions[other].length &&
        permissions[role].every((name) => permissions[other].includes(name));
    // Only the outermost: a role inside another listed role shows under that.
    const outermost = (list) =>
        list.filter((role) => !list.some((other) => isWithin(role, other)));
    const toNode = (role) => {
        const includes = outermost(
            roles.filter((other) => isWithin(other, role))
        );
        return {
            role,
            adds: permissions[role]
                .filter(
                    (name) =>
                        !includes.some((other) =>
                            permissions[other].includes(name)
                        )
                )
                .sort(),
            includes: includes.map(toNode),
        };
    };
    return outermost(roles).map(toNode);
}

import { ChangeEvent, useCallback, useState } from "react";

import { NativeSelect, Spinner } from "@chakra-ui/react";

import { useBackendContext } from "@/contexts/hooks/useBackendContext";
import { User } from "@/types/user";
import { toaster } from "@/utils/toaster";

type UserRole = User["role"];

interface RoleSelectProps {
  user: User;
  disabled?: boolean;
}

export const RoleSelect = ({ user, disabled = true }: RoleSelectProps) => {
  const { backend } = useBackendContext();

  const [role, setRole] = useState(user.role);
  const [loading, setLoading] = useState(false);

  const handleChangeRole = useCallback(
    async (e: ChangeEvent<HTMLSelectElement>) => {
      const previousRole = role;
      const updatedRole = e.currentTarget.value as UserRole;
      setLoading(true);

      try {
        if (!["volunteer", "staff", "admin"].includes(updatedRole)) {
          throw Error("Role is not valid");
        }

        await backend.put(`/users/${user.id}/role`, { role: updatedRole });
        setRole(updatedRole);

        toaster.create({
          title: "Role Updated",
          description: `Updated role from ${previousRole} to ${updatedRole}`,
          type: "success",
        });
      } catch (error) {
        console.error("Error updating user role:", error);

        toaster.create({
          title: "An Error Occurred",
          description: `Role was not updated`,
          type: "error",
        });
      } finally {
        setLoading(false);
      }
    },
    [backend, role, user.id]
  );

  return (
    <NativeSelect.Root disabled={loading || disabled}>
      <NativeSelect.Field
        placeholder="Select role"
        value={role}
        onChange={handleChangeRole}
      >
        <option value="volunteer">Volunteer</option>
        <option value="staff">Staff</option>
        <option value="admin">Admin</option>
      </NativeSelect.Field>
      <NativeSelect.Indicator>
        {loading ? <Spinner size={"xs"} /> : undefined}
      </NativeSelect.Indicator>
    </NativeSelect.Root>
  );
};

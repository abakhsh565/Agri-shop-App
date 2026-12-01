-- The officer list returns the types it declares.
--
-- Symptom: every call raised 42804 — "Returned type character varying(255) does not match expected
-- type text in column 2" — so the field-visit sheet's officer picker received nothing and said
-- "No employees to assign" in a branch that has active employees. The function declares
-- `RETURNS TABLE(user_id uuid, name text, role text)` but selected `u.name` straight from
-- `public.users`, whose column is `character varying(255)`. A `RETURNS TABLE` function is checked
-- at call time, so this failed on the call, not when the function was created.
--
-- The fix is the cast the declaration already promised. No signature, grant, policy or row changes:
-- the same employees, the same branch scoping, only the type the name is returned as.
CREATE OR REPLACE FUNCTION public.list_assignable_officers()
RETURNS TABLE(user_id uuid, name text, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_member public.memberships;
BEGIN
  v_member := public.owner_membership_for_farmers();
  RETURN QUERY
  SELECT u.id, u.name::text, m.role::text
    FROM public.memberships m
    JOIN public.users u ON u.id = m.user_id
   WHERE m.tenant_id = v_member.tenant_id
     AND m.status = 'active'
     AND u.is_active
   ORDER BY u.name;
END;
$function$;

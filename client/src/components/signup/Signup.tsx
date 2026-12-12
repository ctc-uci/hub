import { useEffect } from "react";

import {
  Button,
  Center,
  Link as ChakraLink,
  Field,
  Heading,
  Input,
  Stack,
  VStack,
} from "@chakra-ui/react";

import { useAuthContext } from "@/contexts/hooks/useAuthContext";
import { useBackendContext } from "@/contexts/hooks/useBackendContext";
import { authenticateGoogleUser } from "@/utils/auth/providers";
import { toaster } from "@/utils/toaster";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { FaGoogle } from "react-icons/fa6";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";

const signupSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required"),
  lastName: z.string().trim().min(1, "Last name is required"),
  email: z.string().email("Invalid email address"),
  password: z.string().min(6, "Password must be at least 6 characters long"),
});

type SignupFormValues = z.infer<typeof signupSchema>;

export const Signup = () => {
  const navigate = useNavigate();
  const { signup, handleRedirectResult } = useAuthContext();
  const { backend } = useBackendContext();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    mode: "onBlur",
  });

  const handleSignup = async (data: SignupFormValues) => {
    try {
      const user = await signup({
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        password: data.password,
      });

      if (user) {
        navigate("/dashboard");
      }
    } catch (err) {
      if (err instanceof Error) {
        toaster.create({
          title: "An error occurred",
          description: err.message,
          type: "error",
        });
      }
    }
  };

  const handleGoogleSignup = async () => {
    await authenticateGoogleUser();
  };

  useEffect(() => {
    handleRedirectResult(backend, navigate);
  }, [backend, handleRedirectResult, navigate]);

  return (
    <VStack
      gap={8}
      w="300px"
      mx="auto"
    >
      <Heading>Signup</Heading>

      <form
        onSubmit={handleSubmit(handleSignup)}
        style={{ width: "100%" }}
      >
        <Stack gap={2}>
          <Field.Root
            invalid={!!errors.firstName}
            w={"100%"}
          >
            <Center w="100%">
              <Input
                placeholder="First name"
                type="text"
                size={"lg"}
                w="100%"
                {...register("firstName")}
                name="firstName"
                required
                autoComplete="given-name"
              />
            </Center>
            <Field.ErrorText>
              {errors.firstName?.message?.toString()}
            </Field.ErrorText>
          </Field.Root>
          <Field.Root
            invalid={!!errors.lastName}
            w={"100%"}
          >
            <Center w="100%">
              <Input
                placeholder="Last name"
                type="text"
                size={"lg"}
                w="100%"
                {...register("lastName")}
                name="lastName"
                required
                autoComplete="family-name"
              />
            </Center>
            <Field.ErrorText>
              {errors.lastName?.message?.toString()}
            </Field.ErrorText>
          </Field.Root>
          <Field.Root
            invalid={!!errors.email}
            w={"100%"}
          >
            <Center w="100%">
              <Input
                placeholder="Email"
                type="email"
                size={"lg"}
                w="100%"
                {...register("email")}
                name="email"
                required
                autoComplete="email"
              />
            </Center>
            <Field.ErrorText>
              {errors.email?.message?.toString()}
            </Field.ErrorText>
          </Field.Root>
          <Field.Root
            invalid={!!errors.password}
            w={"100%"}
          >
            <Center w="100%">
              <Input
                placeholder="Password"
                type="password"
                size={"lg"}
                w="100%"
                {...register("password")}
                name="password"
                required
                autoComplete="password"
              />
            </Center>
            <Field.ErrorText>
              {errors.password?.message?.toString()}
            </Field.ErrorText>
            <ChakraLink asChild>
              <Link to="/login">
                <Field.HelperText>Click here to login</Field.HelperText>
              </Link>
            </ChakraLink>
          </Field.Root>

          <Button
            type="submit"
            size={"lg"}
            w="100%"
            disabled={Object.keys(errors).length > 0}
          >
            Signup
          </Button>
        </Stack>
      </form>

      <Button
        variant={"solid"}
        size={"lg"}
        onClick={handleGoogleSignup}
        w="100%"
      >
        <FaGoogle />
        Signup with Google
      </Button>
    </VStack>
  );
};

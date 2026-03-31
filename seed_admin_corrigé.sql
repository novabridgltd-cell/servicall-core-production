--
-- PostgreSQL database dump
--

\restrict dagLbkiRmeW6OpuigQUmhu4B7Hmsxj3bSIG9YumN5TftLi80aACnPyWqdfg8Lue

-- Dumped from database version 14.22 (Ubuntu 14.22-0ubuntu0.22.04.1)
-- Dumped by pg_dump version 14.22 (Ubuntu 14.22-0ubuntu0.22.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: users; Type: TABLE DATA; Schema: public; Owner: servicall
--

COPY public.users (id, open_id, name, email, password_hash, login_method, role, last_signed_in, created_at, updated_at, is_active, assigned_agent_type, callback_phone, callback_notify_mode, is_available_for_transfer) FROM stdin;
1	4Bp0LmQUPZrYEajdDt3oz	System Admin	admin@servicall.com	$2b$12$Awh7AxomgSM1x1NNFxu1luJpsM.TbfDAc4RFiIHMtehF8H.B6RrcO	password	admin	2026-03-29 14:08:41.941	2026-03-29 10:08:41.942652	2026-03-29 10:08:41.942652	t	AI	\N	crm	t
\.


--
-- Name: users_id_seq; Type: SEQUENCE SET; Schema: public; Owner: servicall
--

SELECT pg_catalog.setval('public.users_id_seq', 1, true);


--
-- PostgreSQL database dump complete
--

\unrestrict dagLbkiRmeW6OpuigQUmhu4B7Hmsxj3bSIG9YumN5TftLi80aACnPyWqdfg8Lue


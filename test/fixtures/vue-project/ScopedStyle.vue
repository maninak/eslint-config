<script setup lang="ts">
const props = defineProps<{ title: string }>()
</script>

<template>
  <div class="card">{{ props.title }}</div>
</template>

<style scoped>
/* eslint-disable vue-scoped-css/require-selector-used-inside */
.card textarea {
  field-sizing: content;
}
/* eslint-enable vue-scoped-css/require-selector-used-inside */
</style>
